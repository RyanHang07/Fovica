"""Deterministic layout for the field.

The product groups references by what they are, so the map is laid out the same
way: one group, one lobe. At a few hundred references each lobe has to be a
real, densely packed piece of space and the lobes have to keep their distance
from one another, or the scene's packing pass tears groups apart.

Each region becomes an amorphous ball of nodes built by deterministic
dart-throwing. Candidate points keep a minimum 3D gap and, when projected
through the real perspective camera in the home view and three orbit views,
keep a minimum screen separation. The balls are then packed in the same four
projections by Adam on projected enclosing discs, with extra weight on the
home view and an enclosing-sphere gap in 3D. An outer fixed-point loop rebuilds
the local balls around the normalised centres so the construction units match
the final world scale.

The assembled cloud is normalised exactly as the renderer does (x/y spread
165, depth spread 0.85 of x/y) and emitted with the renderer's transport
scaling undone, so the packed layout arrives already satisfying the renderer's
minimum gap instead of relying on the renderer to untangle it.

Nothing here depends on row order or on a model, so the same library always
produces the same field. `LAYOUT_ALGORITHM` is part of the persisted layout
version: an older database recomputes itself on startup.
"""
from __future__ import annotations

import math
import threading
import time

import numpy as np

KIND_ORDER = ["image", "font", "pdf", "web"]

# Must match the renderer constants in app/src/field/scene.ts.
SPREAD = 1.2
DEPTH_UNITS = 260.0
SPREAD_TARGET = 165.0
DEPTH_RATIO = 0.85
DEFAULT_YAW = 0.62
DEFAULT_PITCH = -0.34

# Perspective camera mirrored from scene.ts.
FOCAL = 900.0
CAMERA = 1150.0

# View-separated dart layout parameters.
BALL_GAP = 41.0
HOME_GAP = 13.5
ORBIT_GAP = 11.5
PACK_STEPS = 500
OUTER_PASSES = 3
DESIGN_SEED = 7

LAYOUT_ALGORITHM = 4

_VIEW_ANGLES = (
    ("home", DEFAULT_YAW, DEFAULT_PITCH),
    ("back", DEFAULT_YAW + math.pi / 2.0, -0.34),
    ("side", DEFAULT_YAW + math.pi, -0.10),
    ("top", DEFAULT_YAW, 0.55),
)
VIEWS = [name for name, _, _ in _VIEW_ANGLES]


def _view_axes(yaw: float, pitch: float) -> tuple[tuple[float, float, float], ...]:
    cos_y, sin_y = math.cos(yaw), math.sin(yaw)
    cos_p, sin_p = math.cos(pitch), math.sin(pitch)
    # Matches rotate()/project() in scene.ts: u is screen right, v is screen
    # down, w points toward the camera.
    return (
        (cos_y, 0.0, -sin_y),
        (sin_y * sin_p, cos_p, cos_y * sin_p),
        (-sin_y * cos_p, sin_p, -cos_y * cos_p),
    )


VIEW_MATS = {
    name: np.array(_view_axes(yaw, pitch), dtype=float)
    for name, yaw, pitch in _VIEW_ANGLES
}
# Stacked matrices keep the four-view dart checks in one vectorised operation.
VIEW_MATS_STACK = np.stack([VIEW_MATS[name] for name in VIEWS])  # (4, 3, 3)
VIEW_MATS_2D_STACK = VIEW_MATS_STACK[:, :2, :]  # (4, 2, 3)
# Flattened matrices for batched projection of many candidate points.
_M2_FLAT = np.concatenate([VIEW_MATS[name][:2].T for name in VIEWS], axis=1)
_VIEW_T_FLAT = np.concatenate([M.T for M in VIEW_MATS_STACK], axis=1)
_DART_BATCH = 2048

# Home view axes retained for callers that imported them from earlier versions.
AXIS_U, AXIS_V, AXIS_W = _view_axes(DEFAULT_YAW, DEFAULT_PITCH)


def _stable(text: str) -> int:
    """Stable small integer for a name. `hash()` is salted per process."""
    total = 0
    for index, char in enumerate(text):
        total = (total * 131 + ord(char) + index) % 8191
    return total


def _segments(counts: np.ndarray):
    """Per-ball slice bookkeeping for a concatenated node array."""
    counts_int = counts.astype(np.int64)
    starts = np.zeros(len(counts_int) + 1, dtype=np.int64)
    np.cumsum(counts_int, out=starts[1:])
    owner = np.repeat(np.arange(len(counts_int), dtype=np.int64), counts_int)
    return counts_int, starts, owner


def _project_ortho_batch(points: np.ndarray) -> np.ndarray:
    return (points @ _M2_FLAT).reshape(len(points), len(VIEWS), 2)


def _project_persp_factory(centre: np.ndarray):
    cv_stack = VIEW_MATS_STACK @ centre  # (4, 3)
    cv_xy = cv_stack[:, :2]
    cv_z = cv_stack[:, 2]

    def project(points: np.ndarray) -> np.ndarray:
        lv = (points @ _VIEW_T_FLAT).reshape(len(points), len(VIEWS), 3)
        persp = FOCAL / (CAMERA + cv_z[None, :] + lv[:, :, 2])
        return (cv_xy[None, :, :] + lv[:, :, :2]) * persp[:, :, None]

    return project


def _dart_fill(
    count: int,
    G: float,
    T_home: float,
    T_orbit: float,
    seed: int,
    project,
    max_attempts: int = 30000,
) -> np.ndarray:
    """Dart-throw `count` points in a ball, keeping 3D and four-view gaps.

    Candidates are generated in batches and filtered against the accepted set in
    one vectorised pass; survivors are then rechecked in order. Because the
    accepted set only grows, a rejected candidate can never become acceptable
    later, so this is equivalent to the one-at-a-time loop but much faster.
    """
    if count <= 1:
        return np.zeros((count, 3), dtype=float)
    rng = np.random.default_rng(seed)
    limits = np.array([T_home, T_orbit, T_orbit, T_orbit], dtype=float)
    limit2 = limits * limits
    G2 = G * G
    R = G * 0.5 * (count / 0.40) ** (1.0 / 3.0) * 1.08
    P = np.empty((count, 3), dtype=float)
    Q = np.empty((count, len(VIEWS), 2), dtype=float)
    m = 0
    attempts = 0
    while m < count:
        if attempts > max_attempts:
            R *= 1.06
            attempts = 0
        batch = min(_DART_BATCH, max_attempts + 1 - attempts)
        dirs = np.empty((batch, 3), dtype=float)
        rands = np.empty(batch, dtype=float)
        for i in range(batch):
            dirs[i] = rng.normal(size=3)
            rands[i] = rng.random()
        norms = np.sqrt(np.einsum("ij,ij->i", dirs, dirs))
        dirs /= (norms + 1e-12)[:, None]
        cand = (dirs * R) * (rands ** (1.0 / 3.0))[:, None]
        if m:
            c2 = np.einsum("ij,ij->i", cand, cand)
            p2 = np.einsum("ij,ij->i", P[:m], P[:m])
            d2 = c2[:, None] + p2[None, :] - 2.0 * (cand @ P[:m].T)
            survivors = np.nonzero(d2.min(axis=1) >= G2)[0]
            if len(survivors):
                q = project(cand[survivors])
                q2 = np.einsum("bvk,bvk->bv", q, q)
                q_acc = Q[:m]
                q_acc2 = np.einsum("mvk,mvk->mv", q_acc, q_acc)
                keep = np.ones(len(survivors), dtype=bool)
                for v in range(len(VIEWS)):
                    d2v = (
                        q2[:, v][:, None]
                        + q_acc2[None, :, v]
                        - 2.0 * (q[:, v, :] @ q_acc[:, v, :].T)
                    )
                    keep &= d2v.min(axis=1) >= limit2[v]
                survivors = survivors[keep]
        else:
            survivors = np.arange(batch)
        pos = 0
        for raw_idx in survivors:
            idx = int(raw_idx)
            attempts += idx - pos
            pt = cand[idx]
            q = project(pt[None, :])[0]
            accept = True
            if m:
                diff = P[:m] - pt
                if np.einsum("ij,ij->i", diff, diff).min() < G2:
                    accept = False
                else:
                    dq = Q[:m] - q
                    if (np.einsum("mvd,mvd->mv", dq, dq) < limit2).any():
                        accept = False
            if accept:
                P[m] = pt
                Q[m] = q
                m += 1
                attempts = 0
                pos = idx + 1
                if m >= count:
                    break
            else:
                attempts += 1
                pos = idx + 1
        if m < count:
            attempts += batch - pos
    return P


def _build_dart_ball_ortho(
    count: int,
    G: float,
    T_home: float,
    T_orbit: float,
    seed: int,
    max_attempts: int = 30000,
) -> np.ndarray:
    """Amorphous 3D ball whose four orthographic projections stay separated."""
    P = _dart_fill(
        count, G, T_home, T_orbit, seed, _project_ortho_batch, max_attempts
    )
    if count > 1:
        P -= P.mean(0)
    return P


def _build_dart_ball_persp(
    count: int,
    centre: np.ndarray,
    G: float,
    T_home: float,
    T_orbit: float,
    seed: int,
    max_attempts: int = 30000,
):
    """Build local offsets around world `centre`; perspective camera is exact."""
    centre = np.asarray(centre, dtype=float)
    if count <= 1:
        return np.zeros((count, 3), dtype=float), centre.copy(), 0.0
    P = _dart_fill(
        count,
        G,
        T_home,
        T_orbit,
        seed,
        _project_persp_factory(centre),
        max_attempts,
    )
    offset = P.mean(0)
    return P - offset, centre + offset, 0.0


def _build_balls_ortho(counts, G, T_home, T_orbit, seed=DESIGN_SEED):
    balls = {}
    for idx, (name, count) in enumerate(
        sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
    ):
        s = 0xD1A7 + seed * 131 + idx * 17 + sum(ord(c) for c in name)
        pts = _build_dart_ball_ortho(count, G, T_home, T_orbit, seed=s)
        r3 = float(np.linalg.norm(pts, axis=1).max()) if len(pts) else 0.0
        balls[name] = {"count": count, "pts": pts, "r3": r3}
    return balls


def _build_balls_persp(counts, centres, G, T_home, T_orbit, seed=DESIGN_SEED):
    balls = {}
    new_centres = {}
    names_sorted = [
        nm for nm, _ in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
    ]
    for idx, name in enumerate(names_sorted):
        count = counts[name]
        s = 0xD1A7 + seed * 131 + idx * 17 + sum(ord(c) for c in name)
        pts, c_new, _R = _build_dart_ball_persp(
            count, centres[name], G, T_home, T_orbit, seed=s
        )
        r3 = float(np.linalg.norm(pts, axis=1).max()) if len(pts) else 0.0
        balls[name] = {"count": count, "pts": pts, "r3": r3}
        new_centres[name] = c_new
    return balls, new_centres


def _pack_adam(
    names,
    radii,
    gap,
    weights=None,
    steps=350,
    restarts=1,
    seed=0,
    init=None,
):
    """Adam circle packing used to seed the ball centres in home view."""
    n = len(names)
    rad = np.array([radii[nm] for nm in names], dtype=float)
    cons = gap * (rad[:, None] + rad[None, :])
    np.fill_diagonal(cons, 0.0)
    c = np.zeros((n, 2))
    placed: list[int] = []
    for raw_idx in np.argsort(-rad):
        idx = int(raw_idx)
        if not placed:
            c[idx] = [0.0, 0.0]
        else:
            max_placed = max(float(rad[j]) for j in placed)
            best = None
            for trial in range(360):
                ang = trial * math.tau / 360 + 0.41
                d = gap * (float(rad[idx]) + max_placed)
                px = d * math.cos(ang)
                py = d * math.sin(ang)
                for _ in range(30):
                    ok = True
                    for j in placed:
                        dx = px - c[j, 0]
                        dy = py - c[j, 1]
                        req = float(cons[idx, j]) * 1.002
                        if dx * dx + dy * dy < req * req:
                            ok = False
                            break
                    if ok:
                        break
                    px *= 1.08
                    py *= 1.08
                pt = np.array([px, py])
                norm = float(np.linalg.norm(pt))
                if best is None or norm < best[1]:
                    best = (pt, norm)
            c[idx] = best[0]
        placed.append(idx)
    iu, ju = np.triu_indices(n, 1)
    cij = cons[iu, ju]
    w = np.ones(n) if weights is None else np.array([weights[nm] for nm in names], dtype=float)
    W = w.sum()
    scaleR = float(np.mean(rad))
    rng = np.random.default_rng(seed)
    if init is not None:
        c = np.array([init[nm] for nm in names], dtype=float)
        c -= c.mean(0)
    best = None
    for rs in range(restarts):
        cc = c.copy() if rs == 0 else c + rng.normal(0, scaleR * 0.15, c.shape)
        cc -= cc.mean(0)
        m = np.zeros_like(cc)
        v = np.zeros_like(cc)
        for t in range(1, steps + 1):
            cb = (cc * w[:, None]).sum(0) / W
            grad = 2.0 * (cc - cb) * w[:, None] / W
            diff = cc[iu] - cc[ju]
            dist = np.sqrt((diff * diff).sum(1))
            viol = cij - dist
            mask = viol > 0
            if mask.any():
                coeff = 80.0 * (0.2 + (t / steps) ** 2)
                safe = np.where(dist > 1e-9, dist, 1.0)
                mult = np.where(mask, -coeff * viol / safe, 0.0)
                gp = mult[:, None] * diff
                g = np.zeros_like(cc)
                np.add.at(g, iu, gp)
                np.add.at(g, ju, -gp)
                grad += g
            lr = 0.15 * scaleR * (0.2 + 0.8 * (1 - t / steps))
            m = 0.9 * m + 0.1 * grad
            v = 0.999 * v + 0.001 * (grad * grad)
            mh = m / (1 - 0.9 ** t)
            vh = v / (1 - 0.999 ** t)
            cc -= lr * mh / (np.sqrt(vh) + 1e-8)
            if t % 20 == 0:
                cc -= cc.mean(0)
        for _ in range(120):
            diff = cc[iu] - cc[ju]
            dist = np.sqrt((diff * diff).sum(1))
            viol = cij - dist
            mask = viol > 1e-6
            if not mask.any():
                break
            safe = np.where(dist > 1e-9, dist, 1.0)
            push = np.where(mask, viol * 0.5 / safe, 0.0)[:, None] * diff
            corr = np.zeros_like(cc)
            np.add.at(corr, iu, push)
            np.add.at(corr, ju, -push)
            cc += corr
        diff = cc[iu] - cc[ju]
        dist = np.sqrt((diff * diff).sum(1))
        minv = float((dist - cij).min()) if len(dist) else 0.0
        cb = (cc * w[:, None]).sum(0) / W
        vv = float((((cc - cb) ** 2).sum(1) * w).sum() / W)
        if minv >= -1e-3 and (best is None or vv < best[1]):
            best = (cc.copy(), vv)
    return best[0]


def _uniform_normalise(C, L, counts, lmean, lvar, total):
    """Normalise x/y spread to SPREAD_TARGET, scaling local offsets too."""
    mean_c = (C * counts[:, None]).sum(0) / total
    ci = C + lmean
    var = (((ci - mean_c) ** 2 + lvar) * counts[:, None]).sum(0) / total
    spread = math.sqrt((var[0] + var[1]) / 2.0)
    k = SPREAD_TARGET / spread if spread > 1e-9 else 1.0
    Cnew = (C - mean_c) * k
    L *= k
    lmean *= k
    lvar *= k * k
    return Cnew, k


def _project_all(C, L, owner, starts, view):
    """Exact perspective ball screen centres/radii and projected node coords."""
    M = VIEW_MATS[view]
    cv = C @ M.T
    p = FOCAL / (CAMERA + cv[:, 2])
    S = cv[:, :2] * p[:, None]
    Lv = L @ M.T
    cv_nodes = cv[owner]
    pp = FOCAL / (CAMERA + cv_nodes[:, 2] + Lv[:, 2])
    sx = (cv_nodes[:, 0] + Lv[:, 0]) * pp
    sy = (cv_nodes[:, 1] + Lv[:, 1]) * pp
    dist = np.hypot(sx - S[owner, 0], sy - S[owner, 1])
    radii = np.maximum.reduceat(dist, starts[:-1])
    return S, radii, cv, p


def _screen_grad_to_world(gS, cv, p, M, S):
    gu = gS[:, 0] * p
    gv = gS[:, 1] * p
    gw = -(p / FOCAL) * (gS[:, 0] * S[:, 0] + gS[:, 1] * S[:, 1])
    return np.stack([gu, gv, gw], axis=1) @ M


def _pack_centres(
    balls,
    names,
    counts,
    T_home,
    T_orbit,
    G,
    steps=PACK_STEPS,
    seed=DESIGN_SEED,
    z_weight=30.0,
    verbose=False,
    lr_scale=0.07,
    weight3d=200.0,
    orbit_weight=1.5,
    home_weight=60.0,
    compact_weight=1.0,
    init_centres=None,
    cent_factor=0.97,
    cent_margin=2.0,
):
    n = len(names)
    counts = np.asarray(counts, dtype=float)
    total = float(counts.sum())
    q = counts / total
    _counts_int, starts, owner = _segments(counts)
    L = np.vstack([balls[nm]["pts"] for nm in names]).astype(float, copy=True)
    lmean = np.zeros((n, 3), dtype=float)
    lvar = np.zeros((n, 3), dtype=float)
    for i in range(n):
        seg = L[starts[i]:starts[i + 1]]
        mu = seg.mean(0)
        lmean[i] = mu
        lvar[i] = ((seg - mu) ** 2).mean(0)
    r3 = np.array([balls[nm]["r3"] for nm in names], dtype=float)
    if init_centres is None:
        P = _pack_adam(
            names,
            {nm: float(r3[i] * 0.75 + T_home * 0.5) for i, nm in enumerate(names)},
            1.0,
            weights={nm: int(balls[nm]["count"]) for nm in names},
            steps=350,
            restarts=1,
            seed=seed,
        )
        cv = np.zeros((n, 3), dtype=float)
        p0 = FOCAL / CAMERA
        cv[:, 0] = P[:, 0] / p0
        cv[:, 1] = P[:, 1] / p0
        C = cv @ VIEW_MATS["home"]
        rng = np.random.default_rng(seed)
        C += rng.normal(0, 8.0, C.shape)
    else:
        C = np.array([init_centres[nm] for nm in names], dtype=float)
    C, k0 = _uniform_normalise(C, L, counts, lmean, lvar, total)
    r3 = r3 * k0
    m = np.zeros_like(C)
    v = np.zeros_like(C)
    beta1, beta2 = 0.9, 0.999
    iu, ju = np.triu_indices(n, 1)
    pair_counts = counts[iu] + counts[ju]
    w_home = home_weight * pair_counts / total
    w_orbit = orbit_weight * pair_counts / total
    w_3d = weight3d * pair_counts / total
    for t in range(1, steps + 1):
        frac = t / steps
        lr = lr_scale * 58.0 * (1.0 - 0.85 * frac)
        grad = np.zeros_like(C)
        comp = compact_weight * (0.1 + 0.9 * (1.0 - frac))
        M_home = VIEW_MATS["home"]
        cvh = C @ M_home.T
        ph = FOCAL / (CAMERA + cvh[:, 2])
        Sh = cvh[:, :2] * ph[:, None]
        Sbar = (Sh * q[:, None]).sum(0)
        dS = Sh - Sbar
        gS = 2.0 * comp * q[:, None] * dS
        grad += _screen_grad_to_world(gS, cvh, ph, M_home, Sh)
        losses = {}
        for view in VIEWS:
            S, radii, cvv, p = _project_all(C, L, owner, starts, view)
            extra = T_home if view == "home" else T_orbit
            diff = S[iu] - S[ju]
            dist = np.sqrt((diff * diff).sum(1))
            req = radii[iu] + radii[ju] + extra
            if view == "home":
                req = np.maximum(
                    req,
                    cent_factor * 2.0 * np.maximum(radii[iu], radii[ju]) + cent_margin,
                )
            viol = req - dist
            mask = viol > 0
            if mask.any():
                w = w_home if view == "home" else w_orbit
                h = np.where(mask, viol, 0.0)
                loss = float((w * h * h).sum())
                coef = np.where(mask, -2.0 * w * h / np.maximum(dist, 1e-9), 0.0)
                gpair = coef[:, None] * diff
                gS = np.zeros_like(S)
                np.add.at(gS, iu, gpair)
                np.add.at(gS, ju, -gpair)
                grad += _screen_grad_to_world(gS, cvv, p, VIEW_MATS[view], S)
                losses[view] = (round(loss, 1), int(mask.sum()))
            else:
                losses[view] = (0.0, 0)
        diff3 = C[iu] - C[ju]
        dist3 = np.sqrt((diff3 * diff3).sum(1))
        req3 = r3[iu] + r3[ju] + G
        viol3 = req3 - dist3
        mask3 = viol3 > 0
        nviol3 = int(mask3.sum())
        if nviol3:
            h3 = np.where(mask3, viol3, 0.0)
            coef3 = np.where(mask3, -2.0 * w_3d * h3 / np.maximum(dist3, 1e-9), 0.0)
            gpair3 = coef3[:, None] * diff3
            g3 = np.zeros_like(C)
            np.add.at(g3, iu, gpair3)
            np.add.at(g3, ju, -gpair3)
            grad += g3
        mean_now = (C * counts[:, None]).sum(0) / total
        ci = C + lmean
        var = (((ci - mean_now) ** 2 + lvar) * counts[:, None]).sum(0) / total
        stdz = math.sqrt(float(var[2]))
        stdx = math.sqrt(float(var[0]))
        stdy = math.sqrt(float(var[1]))
        target_z = DEPTH_RATIO * (stdx + stdy) / 2.0
        dz = stdz - target_z
        if stdz > 1e-9:
            grad[:, 2] += (
                2.0
                * z_weight
                * dz
                * q
                * ((C[:, 2] + lmean[:, 2]) - mean_now[2])
                / stdz
            )
        m = beta1 * m + (1.0 - beta1) * grad
        v = beta2 * v + (1.0 - beta2) * grad * grad
        mh = m / (1.0 - beta1 ** t)
        vh = v / (1.0 - beta2 ** t)
        C -= lr * mh / (np.sqrt(vh) + 1e-8)
        C, kscale = _uniform_normalise(C, L, counts, lmean, lvar, total)
        if abs(kscale - 1.0) > 1e-12:
            r3 = r3 * kscale
        if verbose and (t == 1 or t % 100 == 0 or t == steps):
            print(
                f"  t{t}: k={kscale:.3f} home={losses['home']} back={losses['back']} "
                f"side={losses['side']} top={losses['top']} 3d={nviol3} "
                f"stdz={stdz:.0f}/{target_z:.0f}",
                flush=True,
            )
    return C, L, k0


def _assemble_normalise(C, L, counts, starts, owner):
    Fp = C[owner] + L
    mean0 = Fp.mean(0)
    c = Fp - mean0
    N = len(c)
    spread = math.sqrt(
        (float(np.sum(c[:, 0] ** 2)) + float(np.sum(c[:, 1] ** 2))) / (2.0 * N)
    )
    a = SPREAD_TARGET / spread if spread > 1e-9 else 1.0
    c *= a
    sx = math.sqrt(float(np.mean(c[:, 0] ** 2)))
    sy = math.sqrt(float(np.mean(c[:, 1] ** 2)))
    target = DEPTH_RATIO * (sx + sy) / 2.0
    sz = math.sqrt(float(np.mean(c[:, 2] ** 2)))
    kz = target / sz if sz > 1e-9 else 1.0
    c[:, 2] *= kz
    scale = np.array([a, a, a * kz], dtype=float)
    C2 = (C - mean0) * scale
    L2 = L * scale
    return c[:, 0].copy(), c[:, 1].copy(), c[:, 2].copy(), C2, L2, a


def _run_design(
    counts,
    G=BALL_GAP,
    T_home=HOME_GAP,
    T_orbit=ORBIT_GAP,
    seed=DESIGN_SEED,
    steps=PACK_STEPS,
    outer=OUTER_PASSES,
    verbose=False,
):
    names_sorted = [
        nm for nm, _ in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
    ]
    counts_arr = np.array([counts[nm] for nm in names_sorted], dtype=float)
    counts_int, starts, owner = _segments(counts_arr)
    balls = _build_balls_ortho(counts, G, T_home, T_orbit, seed=seed)
    C, L, _k0 = _pack_centres(
        balls,
        names_sorted,
        counts_arr,
        T_home,
        T_orbit,
        G,
        steps=steps,
        seed=seed,
        verbose=verbose,
    )
    x, y, z, C2, _L2, a_sc = _assemble_normalise(C, L, counts_arr, starts, owner)
    factor = 1.0
    for it in range(outer):
        centres = {nm: C2[i] for i, nm in enumerate(names_sorted)}
        Gh, Th, To = G * factor, T_home * factor, T_orbit * factor
        balls, new_centres = _build_balls_persp(
            counts, centres, Gh, Th, To, seed=seed
        )
        C, L, _k0 = _pack_centres(
            balls,
            names_sorted,
            counts_arr,
            Th,
            To,
            Gh,
            steps=steps,
            seed=seed,
            init_centres=new_centres,
            verbose=False,
        )
        r_in = float(np.mean([balls[nm]["r3"] for nm in names_sorted]))
        r_out = float(
            np.mean(
                [
                    np.linalg.norm(L[starts[i]:starts[i + 1]], axis=1).max()
                    for i in range(len(names_sorted))
                ]
            )
        )
        g = r_out / r_in if r_in > 1e-9 and r_out > 1e-9 else 1.0
        x, y, z, C2, _L2, a_sc = _assemble_normalise(
            C, L, counts_arr, starts, owner
        )
        if verbose:
            print(f" outer {it}: factor={factor:.3f} g={g:.3f} a={a_sc:.3f}", flush=True)
        factor = factor * g * a_sc
        if abs(g * a_sc - 1.0) < 0.01:
            break
    return x, y, z, names_sorted, counts_int, starts


def _read(conn) -> dict:
    rows = conn.execute(
        "SELECT asset_id, x, y, z, revision, layout_version FROM layout_rows "
        "ORDER BY asset_id"
    ).fetchall()
    items = [
        {
            "assetId": r[0],
            "x": r[1],
            "y": r[2],
            "z": r[3] if r[3] is not None else 0.0,
            "revision": r[4],
            "layoutVersion": r[5],
        }
        for r in rows
    ]
    version = max((item["layoutVersion"] or 1 for item in items), default=1)
    return {
        "rows": items,
        "layoutVersion": version,
        "computedAt": "",
        "meta": {"computedMs": 0, "assetCount": len(items)},
    }


def compute_layout(conn, force: bool = False) -> dict:
    rows = conn.execute(
        "SELECT id, region, region_index, kind, seed FROM assets "
        "WHERE superseded_by IS NULL AND retired_at IS NULL "
        "ORDER BY asset_index"
    ).fetchall()
    count = len(rows)
    if count == 0:
        conn.execute("DELETE FROM layout_rows")
        conn.commit()
        return _read(conn)

    existing = conn.execute(
        "SELECT COUNT(*), MAX(layout_version) FROM layout_rows"
    ).fetchone()
    if (
        not force
        and existing[0] == count
        and existing[0] > 0
        and (existing[1] or 0) == LAYOUT_ALGORITHM
    ):
        return _read(conn)

    version = LAYOUT_ALGORITHM

    groups: dict[str, list[tuple]] = {}
    for row in rows:
        groups.setdefault(row[1], []).append(row)
    counts = {name: len(members) for name, members in groups.items()}

    x, y, z, names_sorted, counts_int, starts = _run_design(counts)

    positions: dict[str, tuple[float, float, float]] = {}
    for index, name in enumerate(names_sorted):
        members = groups[name]
        ordered = sorted(
            members,
            key=lambda row: (
                KIND_ORDER.index(row[3]) if row[3] in KIND_ORDER else 99,
                row[4] or 0,
                row[0],
            ),
        )
        start = int(starts[index])
        for offset, row in enumerate(ordered, start=start):
            positions[row[0]] = (
                float(x[offset]),
                float(y[offset]),
                float(z[offset]),
            )

    # The renderer multiplies x/y by SPREAD and z by DEPTH_UNITS and clamps
    # z to [-1, 1]; undo x/y and normalise z to its own extent so nothing is
    # clipped before the renderer's (now identity) depth normalisation.
    max_z = max((abs(p[2]) for p in positions.values()), default=1.0) or 1.0
    payload = [
        (
            asset_id,
            px / SPREAD,
            py / SPREAD,
            max(-1.0, min(1.0, pz / max_z)),
            1,
            version,
        )
        for asset_id, (px, py, pz) in positions.items()
    ]
    conn.execute("DELETE FROM layout_rows")
    conn.executemany(
        "INSERT INTO layout_rows (asset_id, x, y, z, revision, layout_version) "
        "VALUES (?, ?, ?, ?, ?, ?)",
        payload,
    )
    conn.commit()
    return _read(conn)


_SCHEDULE_LOCK = threading.Lock()
_SCHEDULED: dict[str, bool] = {}  # db path -> another run was asked for
_SETTLE_SECONDS = 0.4


def schedule_recompute(db_path: str) -> None:
    """Recompute off the request path so ingest never waits on layout.

    One worker per database. Requests that arrive while it runs are merged into
    one more run, so a burst of imports costs two layouts rather than one each.
    The worker opens its own connection: a background write should not race the
    request thread's transaction.
    """
    with _SCHEDULE_LOCK:
        if db_path in _SCHEDULED:
            _SCHEDULED[db_path] = True
            return
        _SCHEDULED[db_path] = False

    def work():
        from .db.connection import open_db

        while True:
            time.sleep(_SETTLE_SECONDS)
            with _SCHEDULE_LOCK:
                _SCHEDULED[db_path] = False
            try:
                conn = open_db(db_path)
                try:
                    compute_layout(conn, force=True)
                finally:
                    conn.close()
            except Exception as exc:  # pragma: no cover - logged by caller
                print(f"[fovica] layout recompute failed: {exc}", flush=True)
            with _SCHEDULE_LOCK:
                if not _SCHEDULED[db_path]:
                    del _SCHEDULED[db_path]
                    return

    threading.Thread(target=work, name="fovica-layout", daemon=True).start()
