"""Write the CLIP files the sidecar runs on, and prove they match the original.

    python sidecar/tools/export_clip.py [output folder]

Needs the `export` extra (PyTorch), which the sidecar itself does not. The
files are published only after the comparison with PyTorch passes.
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import sys

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from fovica import clip_input, embeddings  # noqa: E402

TEXTS = ["", "poster", "Didone editorial", "café crème", "日本語 ポスター", "red/blue #ff0000"]
SIZES = [(224, 224), (640, 480), (90, 700), (1440, 900), (37, 911), (2000, 1301)]


def store_compactly(path: str) -> None:
    """Keep a weight in 16 bits where that loses nothing; it is widened on load.

    Most of CLIP was published in 16 bits, so this nearly halves the files.
    Rounding the remaining weights too changed references' nearest neighbours.
    """
    import onnx
    from onnx import TensorProto, helper, numpy_helper

    model = onnx.load(path)
    widen = []
    for weight in model.graph.initializer:
        if weight.data_type != TensorProto.FLOAT:
            continue
        values = numpy_helper.to_array(weight)
        with np.errstate(over="ignore"):
            half = values.astype(np.float16)
        if values.size < 1000 or not np.array_equal(half.astype(np.float32), values):
            continue
        name = weight.name
        weight.CopyFrom(numpy_helper.from_array(half, name + "_16"))
        widen.append(helper.make_node("Cast", [name + "_16"], [name], to=TensorProto.FLOAT))
    nodes = widen + list(model.graph.node)
    del model.graph.node[:]
    model.graph.node.extend(nodes)
    # The exporter notes the source line of every step, with this computer's
    # folder names in it.
    graph = model.graph
    for item in (model, graph, *graph.node, *graph.value_info, *graph.initializer,
                 *graph.input, *graph.output):
        item.ClearField("metadata_props")
        item.ClearField("doc_string")
    onnx.checker.check_model(model)
    onnx.save(model, path)


def hashes(folder: str) -> dict[str, str]:
    files = {}
    for name in ("vision.onnx", "text.onnx", "tokenizer.json"):
        with open(os.path.join(folder, name), "rb") as handle:
            files[name] = hashlib.file_digest(handle, "sha256").hexdigest()
    return files


def main() -> None:
    import onnxruntime
    import torch
    from huggingface_hub import hf_hub_download
    from tokenizers import Tokenizer
    from transformers import CLIPModel, CLIPProcessor

    pinned = {"revision": embeddings.MODEL_REVISION}
    target = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else embeddings.model_dir())
    work = target + ".new"
    os.makedirs(work, exist_ok=True)
    clip = CLIPModel.from_pretrained(embeddings.MODEL_ID, **pinned).eval()
    processor = CLIPProcessor.from_pretrained(embeddings.MODEL_ID, backend="torchvision", **pinned)

    class Vision(torch.nn.Module):
        def __init__(self):
            super().__init__()
            self.model, self.projection = clip.vision_model, clip.visual_projection

        def forward(self, pixel_values):
            return self.projection(self.model(pixel_values=pixel_values).pooler_output)

    class Text(torch.nn.Module):
        def __init__(self):
            super().__init__()
            self.model, self.projection = clip.text_model, clip.text_projection

        def forward(self, input_ids):
            return self.projection(self.model(input_ids=input_ids).pooler_output)

    tokens = torch.export.Dim("tokens", min=2, max=embeddings.MAX_TOKENS)
    options = {"output_names": ["clip_vector"], "dynamo": True, "external_data": False}
    torch.onnx.export(
        Vision(),
        (torch.zeros(1, 3, 224, 224),),
        os.path.join(work, "vision.onnx"),
        input_names=["pixel_values"],
        **options,
    )
    torch.onnx.export(
        Text(),
        (torch.tensor([[49406, 320, 1125, 49407]]),),
        os.path.join(work, "text.onnx"),
        input_names=["input_ids"],
        dynamic_shapes={"input_ids": {1: tokens}},
        **options,
    )
    for name in ("vision.onnx", "text.onnx"):
        store_compactly(os.path.join(work, name))
    shutil.copyfile(
        hf_hub_download(embeddings.MODEL_ID, "tokenizer.json", **pinned),
        os.path.join(work, "tokenizer.json"),
    )

    def session(name):
        return onnxruntime.InferenceSession(
            os.path.join(work, name), providers=["CPUExecutionProvider"]
        )

    def compare(what, ours, original):
        cosine = float(ours @ original / np.linalg.norm(ours) / np.linalg.norm(original))
        if not cosine > 0.99999:
            raise SystemExit(f"{what}: exported CLIP disagrees with the original ({cosine})")

    vision, text = session("vision.onnx"), session("text.onnx")
    tokenizer = Tokenizer.from_file(os.path.join(work, "tokenizer.json"))
    tokenizer.no_padding()
    random = np.random.default_rng(1)
    for width, height in SIZES:
        image = Image.fromarray(random.integers(0, 256, (height, width, 3), dtype=np.uint8))
        original = processor(images=image, return_tensors="pt")
        values = clip_input.pixel_values(image)
        if not np.array_equal(values, original["pixel_values"].numpy()):
            raise SystemExit(f"{width} x {height}: resized pixels differ from torchvision's")
        with torch.no_grad():
            expected = clip.get_image_features(**original).pooler_output.numpy()[0]
        compare(f"{width} x {height}", vision.run(None, {"pixel_values": values})[0][0], expected)
    for sample in TEXTS:
        original = processor(text=[sample], return_tensors="pt")
        ids = tokenizer.encode(sample).ids
        if ids != original["input_ids"][0].tolist():
            raise SystemExit(f"{sample!r}: tokens differ from the original")
        with torch.no_grad():
            expected = clip.get_text_features(**original).pooler_output.numpy()[0]
        compare(repr(sample), text.run(None, {"input_ids": np.array([ids])})[0][0], expected)

    files = hashes(work)
    # Written last: the sidecar treats a folder without it as not installed.
    manifest = {"model": embeddings.MODEL_ID, "revision": embeddings.MODEL_REVISION, "sha256": files}
    os.makedirs(target, exist_ok=True)
    for name in files:
        os.replace(os.path.join(work, name), os.path.join(target, name))
    with open(os.path.join(target, "model.json"), "w", encoding="utf-8") as handle:
        json.dump(manifest, handle, indent=2)
    os.rmdir(work)
    print(f"CLIP matches the original. Written to {target}")


if __name__ == "__main__":
    main()
