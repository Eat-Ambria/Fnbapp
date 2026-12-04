import sys
import fitz  # pymupdf

pdf_path = sys.argv[1]
out_dir = sys.argv[2]

doc = fitz.open(pdf_path)
print(f"Pages: {doc.page_count}")
for i, page in enumerate(doc):
    pix = page.get_pixmap(dpi=120)
    out_path = f"{out_dir}/page-{i+1:02d}.png"
    pix.save(out_path)
    print(f"saved {out_path}")
