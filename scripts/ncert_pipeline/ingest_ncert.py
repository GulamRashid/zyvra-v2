"""Lightweight NCERT PDF ingestion & Hybrid RAG chunker for 8GB RAM CPU-only machines."""

import argparse
import csv
import re
from pathlib import Path
from typing import Dict, List, Tuple

import pymupdf
import pdfplumber
from tqdm import tqdm

from config import INDEX_CSV, NCERT_DIR, embed_texts, format_halfvec, get_supabase


def slugify(text: str) -> str:
    s = re.sub(r"[^a-zA-Z0-9]+", "-", text.lower()).strip("-")
    return s or "item"


def ensure_hierarchy(sb, rows: List[Dict]) -> Dict[Tuple[str, int], str]:
    """
    Create/upsert Exam -> Class Folder -> Subject/Book Folder -> Chapter records.
    Returns mapping (book_code, chapter_no) -> chapter_uuid.
    """
    exam_slug = "ncert-class-6-12"
    existing_exam = sb.table("exams").select("id").eq("slug", exam_slug).execute().data
    if existing_exam:
        exam_id = existing_exam[0]["id"]
    else:
        exam_id = (
            sb.table("exams")
            .insert(
                {
                    "title": "NCERT Foundation (Class 6–12)",
                    "slug": exam_slug,
                    "description": "Official NCERT Class 6 to 12 chapter-wise practice & tests.",
                    "icon": "BookOpen",
                    "display_order": 1,
                    "status": "published",
                }
            )
            .execute()
            .data[0]["id"]
        )

    class_folders: Dict[int, str] = {}
    book_folders: Dict[str, str] = {}
    chapter_map: Dict[Tuple[str, int], str] = {}

    for row in rows:
        cls = int(row["class"])
        subj = row["subject"].strip()
        book = row["book"].strip()
        code = row["code"].strip()
        is_legacy = row["priority"].strip().lower() == "legacy"

        # 1. Class folder
        if cls not in class_folders:
            c_slug = f"ncert-class-{cls}"
            ex = sb.table("folders").select("id").eq("slug", c_slug).execute().data
            if ex:
                class_folders[cls] = ex[0]["id"]
            else:
                class_folders[cls] = (
                    sb.table("folders")
                    .insert(
                        {
                            "exam_id": exam_id,
                            "parent_folder_id": None,
                            "title": f"Class {cls}",
                            "slug": c_slug,
                            "description": f"NCERT Class {cls} Subjects",
                            "display_order": cls,
                            "status": "published",
                        }
                    )
                    .execute()
                    .data[0]["id"]
                )

        # 2. Subject / Book folder
        if code not in book_folders:
            b_title = f"{subj} — {book}" if book.lower() != subj.lower() else subj
            if is_legacy and "legacy" not in b_title.lower() and "old" not in b_title.lower():
                b_title += " (Legacy)"
            b_slug = slugify(f"c{cls}-{code}-{b_title}")
            ex = sb.table("folders").select("id").eq("slug", b_slug).execute().data
            if ex:
                book_folders[code] = ex[0]["id"]
            else:
                book_folders[code] = (
                    sb.table("folders")
                    .insert(
                        {
                            "exam_id": exam_id,
                            "parent_folder_id": class_folders[cls],
                            "title": b_title,
                            "slug": b_slug,
                            "description": f"Class {cls} {b_title}",
                            "display_order": 10 if is_legacy else 1,
                            "status": "published",
                        }
                    )
                    .execute()
                    .data[0]["id"]
                )

        # 3. Chapters
        folder_path = NCERT_DIR / row["folder"].strip()
        pdf_files = sorted(folder_path.glob(f"{code}*.pdf"))
        for pdf_path in pdf_files:
            m = re.search(rf"{re.escape(code)}(\d+)\.pdf$", pdf_path.name, re.I)
            if not m:
                continue
            chap_no = int(m.group(1))
            chap_title = extract_chapter_title(pdf_path, chap_no)
            ch_slug = slugify(f"{code}-ch-{chap_no:02d}")
            ex = sb.table("chapters").select("id").eq("slug", ch_slug).execute().data
            if ex:
                chapter_map[(code, chap_no)] = ex[0]["id"]
            else:
                chapter_map[(code, chap_no)] = (
                    sb.table("chapters")
                    .insert(
                        {
                            "folder_id": book_folders[code],
                            "title": f"Ch {chap_no}: {chap_title}",
                            "slug": ch_slug,
                            "subject": subj,
                            "access_mode": "inherit",
                            "display_order": chap_no,
                            "status": "published",
                        }
                    )
                    .execute()
                    .data[0]["id"]
                )
    return chapter_map


def extract_chapter_title(pdf_path: Path, chap_no: int) -> str:
    """Extract a clean chapter title from page 1 of a born-digital NCERT PDF."""
    try:
        doc = pymupdf.open(pdf_path)
        text = doc[0].get_text("text") if len(doc) > 0 else ""
        doc.close()
        lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
        # Skip boilerplate like 'Chapter 1', 'Reprint 2025-26', codes like '11101CH01'
        candidates = []
        for ln in lines[:12]:
            if re.match(r"^(chapter|unit|\d+|reprint|\d{4,}|rationalised)", ln, re.I):
                continue
            if len(ln) >= 4 and not ln.isupper():
                candidates.append(ln)
            elif len(ln) >= 6 and ln.isupper() and "CHAPTER" not in ln:
                candidates.append(ln.title())
        if candidates:
            title = candidates[0]
            if title.endswith(":") and len(candidates) > 1:
                title = f"{title} {candidates[1]}"
            return title[:120]
    except Exception:
        pass
    return f"Chapter {chap_no}"


def extract_pdf_pages(pdf_path: Path) -> List[Tuple[int, str]]:
    """Extract text + markdown tables page by page with low RAM footprint."""
    pages_out: List[Tuple[int, str]] = []
    doc = pymupdf.open(pdf_path)
    with pdfplumber.open(pdf_path) as plumber:
        for i, page in enumerate(doc):
            page_no = i + 1
            raw_text = page.get_text("text") or ""
            # Append structured tables if present
            table_md = []
            try:
                p_tables = plumber.pages[i].extract_tables() or []
                for tbl in p_tables:
                    cleaned = [[(c or "").replace("\n", " ").strip() for c in row] for row in tbl if any(row)]
                    if len(cleaned) >= 2:
                        header = " | ".join(cleaned[0])
                        rows_str = "\n".join(" | ".join(r) for r in cleaned[1:])
                        table_md.append(f"[TABLE]\n{header}\n{rows_str}\n[/TABLE]")
            except Exception:
                pass
            combined = raw_text.strip()
            if table_md:
                combined += "\n\n" + "\n\n".join(table_md)
            if combined:
                pages_out.append((page_no, combined))
    doc.close()
    return pages_out


def chunk_pages(
    pages: List[Tuple[int, str]], target_words: int = 420, overlap_words: int = 60
) -> List[Tuple[int, int, str, int]]:
    """Split pages into overlapping chunks. Returns (page_no, chunk_idx, content, word_count)."""
    chunks = []
    chunk_idx = 0
    for page_no, text in pages:
        words = text.split()
        if not words:
            continue
        start = 0
        while start < len(words):
            end = min(len(words), start + target_words)
            segment = " ".join(words[start:end])
            w_cnt = end - start
            if w_cnt >= 40 or start == 0:
                chunks.append((page_no, chunk_idx, segment, w_cnt))
                chunk_idx += 1
            if end >= len(words):
                break
            start = max(start + 1, end - overlap_words)
    return chunks


def ingest_books(codes: List[str], class_filter: int = None, chapters_filter: List[int] = None) -> None:
    sb = get_supabase()
    with open(INDEX_CSV, "r", encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))

    if codes:
        rows = [r for r in rows if r["code"].strip() in codes]
    if class_filter is not None:
        rows = [r for r in rows if int(r["class"]) == class_filter]

    if not rows:
        print("No matching books found in index.csv")
        return

    print(f"Ensuring hierarchy for {len(rows)} book(s)...")
    chapter_map = ensure_hierarchy(sb, rows)
    print(f"Hierarchy ready: {len(chapter_map)} chapters mapped.")

    for row in rows:
        cls = int(row["class"])
        subj = row["subject"].strip()
        book = row["book"].strip()
        code = row["code"].strip()
        is_legacy = row["priority"].strip().lower() == "legacy"
        folder_path = NCERT_DIR / row["folder"].strip()
        pdf_files = sorted(folder_path.glob(f"{code}*.pdf"))

        for pdf_path in tqdm(pdf_files, desc=f"Ingesting {code} (Class {cls} {subj})"):
            m = re.search(rf"{re.escape(code)}(\d+)\.pdf$", pdf_path.name, re.I)
            if not m:
                continue
            chap_no = int(m.group(1))
            if chapters_filter and chap_no not in chapters_filter:
                continue
            chap_title = extract_chapter_title(pdf_path, chap_no)

            # Skip if already ingested
            existing = (
                sb.table("ncert_chunks")
                .select("id", count="exact")
                .eq("book_code", code)
                .eq("chapter_no", chap_no)
                .execute()
            )
            if (existing.count or 0) > 0:
                continue

            pages = extract_pdf_pages(pdf_path)
            chunks = chunk_pages(pages)
            if not chunks:
                continue

            # Embed in batches of 40
            batch_size = 40
            for i in range(0, len(chunks), batch_size):
                batch = chunks[i : i + batch_size]
                texts = [c[2] for c in batch]
                vecs = embed_texts(texts, dim=768)
                records = []
                for (page_no, c_idx, content, w_cnt), vec in zip(batch, vecs):
                    cid = f"{code}{chap_no:02d}_p{page_no:02d}_c{c_idx:03d}"
                    records.append(
                        {
                            "chunk_id": cid,
                            "class_num": cls,
                            "subject": subj,
                            "book_title": book,
                            "book_code": code,
                            "chapter_no": chap_no,
                            "chapter_title": chap_title,
                            "is_legacy": is_legacy,
                            "page_no": page_no,
                            "chunk_index": c_idx,
                            "content": content,
                            "word_count": w_cnt,
                            "embedding": format_halfvec(vec),
                        }
                    )
                sb.table("ncert_chunks").upsert(records, on_conflict="chunk_id").execute()

    print("Ingestion complete!")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--code", nargs="*", default=[], help="Book codes e.g. keps2")
    parser.add_argument("--class-num", type=int, default=None, help="Filter by class 6-12")
    parser.add_argument("--chapters", nargs="*", type=int, default=[], help="Optional chapter numbers e.g. 1 2 3")
    parser.add_argument("--all", action="store_true", help="Ingest all 401 PDFs")
    args = parser.parse_args()

    if not args.all and not args.code and args.class_num is None:
        parser.error("Specify --code <book_code>, --class-num <6..12>, or --all")

    ingest_books(args.code, args.class_num, args.chapters or None)
