"""Tests the installer inside Windows Sandbox. Never run it on a normal desktop:
it installs, upgrades and uninstalls the real Fovica.

A .wsb file maps three host folders and starts this script at logon:
  C:\\t\\in      read-only: this file, Fovica_0.0.9_*.exe (built with
               `--config {"version":"0.0.9"}`), Fovica_0.1.0_*.exe, plakát.png
               (any image), username.txt (the builder's Windows user name)
  C:\\t\\out     writable: log.txt and screenshots; the log ends with END
  C:\\t\\driver  read-only: sidecar/dist/service/python
  LogonCommand: C:\\t\\driver\\python.exe -X utf8 C:\\t\\in\\installer_sandbox.py

Status 2026-12-22: only the first install has run; nothing after it is proven.
"""
import ctypes, glob, json, os, re, shutil, sqlite3, subprocess, sys, time, traceback, urllib.request, winreg
from pathlib import Path
from playwright.sync_api import sync_playwright
IN, OUT = Path(r'C:\t\in'), Path(r'C:\t\out')
LOCAL, ROAM = Path(os.environ['LOCALAPPDATA']), Path(os.environ['APPDATA'])
APP, DATA = LOCAL / 'Fovica', ROAM / 'com.fovica.app'
logf = open(OUT / 'log.txt', 'w', encoding='utf-8')
def log(*a): print(*a, file=logf, flush=True)
def ps(c):
    return subprocess.run(['powershell', '-NoProfile', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8;' + c], capture_output=True, text=True, encoding='utf-8').stdout.strip()
def running(): return ps(f"Get-Process -EA 0 | ? {{ $_.Path -like '{APP}\\*' }} | % {{ $_.Name + ' ' + $_.Id }}").split('\n')
def until(f, s, what):
    end = time.time() + s
    while time.time() < end:
        try:
            v = f()
            if v: return v
        except Exception: pass
        time.sleep(.3)
    raise RuntimeError('timeout: ' + what)
def uninstall_key():
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r'Software\Microsoft\Windows\CurrentVersion\Uninstall\Fovica') as k:
            return {n: winreg.QueryValueEx(k, n)[0] for n in ('DisplayVersion', 'EstimatedSize', 'Publisher')}
    except OSError: return None
def shortcuts(): return [p for r in (ROAM / r'Microsoft\Windows\Start Menu', Path.home() / 'Desktop') for p in map(str, r.rglob('*ovica*.lnk'))]
def shot(name): ps(f"Add-Type -A System.Windows.Forms,System.Drawing; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('{OUT / name}')")
def rt(): return json.loads((DATA / 'runtime.json').read_text())
def api(path, body=None, timeout=120):
    r = rt(); q = urllib.request.Request(f"http://{r['host']}:{r['port']}{path}", data=json.dumps(body).encode() if body is not None else None, headers={'Authorization': 'Bearer ' + r['token'], 'Content-Type': 'application/json'})
    return json.load(urllib.request.urlopen(q, timeout=timeout))
def rows(): 
    c = sqlite3.connect(f'file:{DATA / "fovica.db"}?mode=ro', uri=True)
    try: return c.execute('select id,label,kind,length(embedding) from assets order by id').fetchall()
    finally: c.close()
def install(which):
    exe = next(IN.glob(f'Fovica_{which}_*.exe')); t = time.time()
    code = subprocess.run([str(exe), '/S']).returncode
    log(f'INSTALL {which}: exit {code} in {time.time()-t:.0f}s', uninstall_key(), 'exe', (APP / 'Fovica.exe').exists() or list(APP.glob('*.exe')), 'shortcuts', shortcuts())
def start():
    env = {k: v for k, v in os.environ.items() if not k.startswith('PYTHON')}
    env['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS'] = '--remote-debugging-port=9343'
    exe = next(p for p in APP.glob('*.exe') if p.name != 'uninstall.exe'); t = time.time()
    a = subprocess.Popen([str(exe)], env=env, cwd=r'C:\Windows')
    until(lambda: api('/health'), 90, 'service ready'); log(f'START ready after {time.time()-t:.1f}s')
    return a
def close(a):
    ps(f'(Get-Process -Id {a.pid}).CloseMainWindow()'); a.wait(20); time.sleep(4); log('after close still running:', [r for r in running() if r])
def main():
    if os.environ['USERNAME'] != 'WDAGUtilityAccount': raise SystemExit('Windows Sandbox only')
    log('user', os.environ['USERNAME'], 'windows', ps("(Get-CimInstance Win32_OperatingSystem).Version"))
    log('python on PATH:', shutil.which('python'), '| python registry:', ps("Test-Path HKLM:\\SOFTWARE\\Python,HKCU:\\SOFTWARE\\Python"), '| msvcp140 in System32:', os.path.exists(r'C:\Windows\System32\msvcp140.dll'), '| WebView2:', glob.glob(r'C:\Program Files (x86)\Microsoft\EdgeWebView\Application\*\msedgewebview2.exe'))
    # The sandbox registers a WebView2 whose program file is missing. Without the false entry the installer has to add it.
    log('registered WebView2 removed:', ps("reg delete 'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}' /f"))
    install('0.0.9'); a = start()
    with sync_playwright() as pw:
        b = pw.chromium.connect_over_cdp('http://127.0.0.1:9343'); p = b.contexts[0].pages[0]; errs = []; p.on('pageerror', lambda e: errs.append(str(e)))
        r = api('/ingest/images', {'paths': [str(IN / 'plakát.png')]}); log('import', json.dumps(r)[:300])
        p.reload(); time.sleep(3)
        p.get_by_role('tab', name='Upload').or_(p.get_by_role('button', name='Upload')).first.click(); time.sleep(1)
        f = p.locator('input[placeholder*="http"]').first; f.fill('https://eilidhduffy.com/'); f.press('Enter')
        try: until(lambda: len(rows()) > 1 and all(x[3] for x in rows()), 90, 'capture')
        except RuntimeError as e: log(e, p.locator('.capture-error').all_inner_texts())
        time.sleep(3); log('assets', rows(), 'page errors', errs); p.screenshot(path=str(OUT / 'app.png'))
    mods = set(ps(f"Get-Process -EA 0 | ? {{ $_.Path -like '{APP}\\service\\*' }} | % {{ $_.Modules.FileName }}").split('\n'))
    log('service files loaded', len(mods), 'outside app and Windows:', [m for m in mods if m and not m.lower().startswith(('c:\\windows\\', str(APP).lower()))])
    close(a); before = rows(); a = start(); log('RESTART same library:', rows() == before)
    stale = APP / r'service\sidecar\fovica\stale_module.py'; stale.write_text('x=1')
    log('running before upgrade', running()); install('0.1.0')
    log('stale file gone:', not stale.exists(), '| service files', sum(1 for _ in (APP / 'service').rglob('*')), '| runtime.json', (DATA / 'runtime.json').exists())
    try: a.wait(5)
    except Exception: log('OLD APP STILL RUNS')
    (DATA / 'runtime.json').unlink(missing_ok=True)
    a = start(); log('UPGRADE same library:', rows() == before)
    u = api('/ingest/images', {'paths': [str(IN / 'plakát.png')]}); log('import after upgrade', json.dumps(u)[:160])
    names, user = set(), (IN / 'username.txt').read_text().strip()
    for f in APP.rglob('*'):
        if f.is_file():
            d = f.read_bytes()
            if any(re.search(re.escape(user.encode(e)), d, re.I) for e in ('utf-8', 'utf-16le')): names.add(str(f.relative_to(APP)))
    log('installed files with the user name:', names); log('installed MB', round(sum(f.stat().st_size for f in APP.rglob('*') if f.is_file()) / 1048576))
    # The uninstaller window, only to look at it.
    close(a); subprocess.Popen([str(APP / 'uninstall.exe')]); time.sleep(6); shot('uninstall.png')
    ps("Get-Process -EA 0 | ? { $_.MainWindowTitle -like '*Fovica*ninstall*' } | Stop-Process -Force"); time.sleep(2)
    a = start()
    (APP / 'service' / 'mine.txt').write_text('keep')
    subprocess.run([str(APP / 'uninstall.exe'), '/S']); 
    try: until(lambda: uninstall_key() is None, 60, 'uninstall')
    except RuntimeError as e: log(e)
    time.sleep(3)
    log('UNINSTALL key', uninstall_key(), 'left in app folder', [str(p) for p in APP.rglob('*')][:10] if APP.exists() else 'gone', 'shortcuts', shortcuts(), 'running', [r for r in running() if r])
    log('library kept:', rows() == before, sorted(p.name for p in DATA.iterdir()), sum(1 for p in (DATA / 'library').rglob('*') if p.is_file()), 'files')
    install('0.1.0'); a = start(); log('REINSTALL finds library:', rows() == before); close(a)
try: main()
except Exception: log(traceback.format_exc()); shot('fail.png')
log('END'); logf.close()
