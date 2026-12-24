"""PDF ingest pipeline (pypdfium2)."""
import os
import hashlib
import io

import pypdfium2 as pdfium
from PIL import Image

from .common import sha256_file, new_asset_id, ensure_dir, copy_to_library


def ingest_pdf(path: str, library: str, dpi: int = 150) -> list[dict]:
    sha = sha256_file(path)
    pdf = pdfium.PdfDocument(path)
    page_count = len(pdf)

    if page_count > 50:
        page_count = 50  # import first 50 with warning

    # document metadata
    meta = {}
    try:
        meta["title"] = pdf.get_metadata().get("Title")
        meta["author"] = pdf.get_metadata().get("Author")
    except Exception:
        pass

    doc_id = "doc_" + sha[:16]
    rel = copy_to_library(path, library, sha, "pdf")

    results = []
    for i in range(page_count):
        page = pdf[i]
        bitmap = page.render(scale=dpi / 72)
        img = bitmap.to_pil()
        img = img.convert("RGB")

        # save rendered page
        page_dir = os.path.join(library, "rendered", "pdf", doc_id)
        ensure_dir(page_dir)
        page_rel = os.path.join("rendered", "pdf", doc_id, f"page-{i+1:04d}.jpg")
        page_abs = os.path.join(library, page_rel)
        img.save(page_abs, "JPEG", quality=85)

        # thumbnail 768
        thumb_dir = os.path.join(library, "thumbs", sha[:2])
        ensure_dir(thumb_dir)
        thumb_rel = os.path.join("thumbs", sha[:2], f"{sha}_p{i}_768.jpg")
        thumb_abs = os.path.join(library, thumb_rel)
        t = img.copy()
        t.thumbnail((768, 768))
        t.save(thumb_abs, "JPEG", quality=80)

        # extract text
        text = ""
        try:
            text_page = page.get_textpage()
            text = text_page.get_text_range()
        except Exception:
            pass

        from .image import raster_meta

        visual = raster_meta(img, "image/jpeg")
        asset_id = new_asset_id()
        results.append({
            "id": asset_id,
            "sha256": sha,
            "kind": "pdf_page",
            "label": f"{os.path.basename(path)} p.{i+1}",
            "width": img.width,
            "height": img.height,
            "thumbnail": thumb_rel,
            "parentId": doc_id,
            "pageIndex": i,
            "pageCount": page_count,
            "dpi": dpi,
            "text": text,
            "dominant_color": visual["dominant_color"],
            "palette": visual["palette"],
            "dhash": visual["dhash"],
            "original_rel": rel,
            "seed": int(sha[:8], 16) + i,
            "summary": f"Page {i+1} of {page_count}, {img.width}x{img.height}",
        })

    pdf.close()
    return results, meta, doc_id