"""5-Gate Zero-Error NCERT Question Generator & Verifier (Two-Tier Gemini + SymPy + Hybrid RAG)."""

import argparse
import json
import math
import random
import re
import time
from typing import Dict, List, Literal, Optional, Tuple

from google.genai import types
from pydantic import BaseModel, Field
import sympy as sp

from config import KEY_POOL, embed_texts, format_halfvec, get_supabase


class OptionItem(BaseModel):
    en: str
    hi: str


class DiagramItem(BaseModel):
    type: Literal["mermaid", "svg"]
    code: str


class DistractorNotes(BaseModel):
    A: Optional[OptionItem] = None
    B: Optional[OptionItem] = None
    C: Optional[OptionItem] = None
    D: Optional[OptionItem] = None


class GeneratedQuestion(BaseModel):
    question_type: Literal["mcq", "statement", "matching"]
    question_text: str
    question_text_hi: str
    options: List[OptionItem] = Field(min_length=4, max_length=4)
    correct_answer: Literal["A", "B", "C", "D"]
    explanation: str
    explanation_hi: str
    distractor_notes: DistractorNotes
    bloom_level: Literal["remember", "apply", "analyze"]
    difficulty: Literal["easy", "medium", "hard"]
    cited_chunk_ids: List[str] = Field(min_length=1)
    tags: List[str] = Field(default_factory=list)
    verification_expr: Optional[str] = None
    diagram: Optional[DiagramItem] = None


class BatchOutput(BaseModel):
    questions: List[GeneratedQuestion]


class BlindSolveItem(BaseModel):
    idx: int
    answer: Literal["A", "B", "C", "D"]
    note: str


class BlindSolveBatch(BaseModel):
    solutions: List[BlindSolveItem]


def slugify(text: str) -> str:
    return re.sub(r"[^a-zA-Z0-9]+", "-", text.lower()).strip("-") or "test"


def call_gemini_json(models: List[str], system_inst: str, prompt: str, schema_cls):
    """Call Gemini with structured JSON output, multi-key rotation, and model fallback."""
    last_err = None
    for model in models:
        for _ in range(len(KEY_POOL.clients)):
            client = KEY_POOL.next_client()
            try:
                resp = client.models.generate_content(
                    model=model,
                    contents=prompt,
                    config=types.GenerateContentConfig(
                        system_instruction=system_inst,
                        response_mime_type="application/json",
                        response_schema=schema_cls,
                        temperature=0.3,
                    ),
                )
                return schema_cls.model_validate_json(resp.text), model
            except Exception as exc:
                last_err = exc
                msg = str(exc).lower()
                if any(tok in msg for tok in ("403", "401", "permission_denied", "unauthenticated", "suspended", "api_key_invalid", "account_state_invalid")):
                    KEY_POOL.mark_dead(client, str(exc))
                    continue
                if "429" in msg or "quota" in msg or "resource_exhausted" in msg:
                    KEY_POOL.mark_rate_limited(client, 35.0)
                    continue
                if "503" in msg or "unavailable" in msg or "404" in msg or "not_found" in msg:
                    break  # Immediately try next fallback model
                time.sleep(2.0)
    raise RuntimeError(f"Gemini call failed across {models}: {last_err}")


def check_bilingual_parity(q: GeneratedQuestion) -> Tuple[bool, str]:
    """Gate 3a: Verify multi-digit numbers/years in English appear in Hindi text."""
    nums_en = set(re.findall(r"\b\d{2,4}\b", q.question_text))
    if not nums_en:
        return True, "ok"
    missing = [n for n in nums_en if n not in q.question_text_hi]
    if missing:
        return False, f"Numbers missing in Hindi: {missing}"
    return True, "ok"


def check_sympy_expr(q: GeneratedQuestion) -> Tuple[bool, str]:
    """Gate 3b: Safely evaluate optional verification_expr using SymPy."""
    if not q.verification_expr:
        return True, "no_math_expr"
    try:
        expr = q.verification_expr.strip()
        if "=" in expr and "==" not in expr:
            lhs, rhs = expr.split("=", 1)
            diff = sp.simplify(sp.sympify(lhs) - sp.sympify(rhs))
            return (diff == 0), f"sympy_diff={diff}"
        val = sp.sympify(expr)
        return (val is not None), f"sympy_val={val}"
    except Exception as exc:
        return False, f"sympy_err={exc}"


def build_pattern_counts(total_q: int) -> Dict[str, int]:
    """
    Balanced Exam-Authentic + Zero-Fatigue Mix:
    - 50% Direct MCQs (30% crisp 1-4 word Testbook-style + 20% conceptual/NOT-trap/sequence)
    - 20% Statement-Based / How-Many-Pairs
    - 15% Match-the-Following (2-column table)
    - 15% Assertion-Reasoning
    """
    stmt = max(1, round(total_q * 0.20))
    match = max(1, round(total_q * 0.15))
    ar = max(1, round(total_q * 0.15))
    mcq = max(1, total_q - (stmt + match + ar))
    short_mcq = max(1, round(mcq * 0.60))
    concept_mcq = max(0, mcq - short_mcq)
    return {
        "statement": stmt,
        "matching": match,
        "assertion_reason": ar,
        "mcq": mcq,
        "short_mcq": short_mcq,
        "concept_mcq": concept_mcq,
    }


def balance_options(q: GeneratedQuestion, target_idx: Optional[int] = None) -> None:
    """Place correct option at target_idx (or random) and shuffle distractors; remap distractor_notes."""
    lower_opts = " ".join(o.en.lower() for o in q.options)
    # Only skip shuffling if options are fixed-order "Both 1 and 2 / Neither 1 nor 2"
    if any(k in lower_opts for k in ("both 1", "neither 1", "both (a)", "neither (a)", "none of the", "all of the")):
        return
    old_correct_idx = ord(q.correct_answer) - 65
    notes_dict = {
        k: getattr(q.distractor_notes, k)
        for k in ("A", "B", "C", "D")
    }
    correct_pair = (q.options[old_correct_idx], None)
    wrong_pairs = [
        (q.options[i], notes_dict.get(chr(65 + i)))
        for i in range(4) if i != old_correct_idx
    ]
    random.shuffle(wrong_pairs)
    dest_idx = target_idx if target_idx is not None else random.randint(0, 3)

    new_options = [None] * 4
    new_notes = {}
    wrong_iter = iter(wrong_pairs)
    for new_i in range(4):
        if new_i == dest_idx:
            new_options[new_i] = correct_pair[0]
            q.correct_answer = chr(65 + new_i)
        else:
            opt_obj, note_val = next(wrong_iter)
            new_options[new_i] = opt_obj
            if note_val:
                new_notes[chr(65 + new_i)] = note_val
    q.options = new_options
    q.distractor_notes = DistractorNotes(**new_notes)


def generate_batch(
    chunks: List[Dict],
    cross_chunks: List[Dict],
    ncert_ref: str,
    subject: str,
    batch_size: int,
    counts: Dict[str, int],
) -> List[GeneratedQuestion]:
    all_chunks = chunks + cross_chunks
    chunk_block = "\n\n".join(
        f"[{c['chunk_id']} | Class {c['class_num']} {c['subject']} | p.{c['page_no']}]\n{c['content']}"
        for c in all_chunks
    )

    system_inst = f"""You are a Senior Commission Paper Setter (UPSC/BPSC/State PCS) for Zyvra.
RULES:
1. GROUNDING: Every question MUST be strictly grounded in the provided NCERT chunks. Cite exact chunk IDs in `cited_chunk_ids`.
2. ZERO TRIVIAL QUESTIONS: Never write superficial one-liners. Craft analytical, conceptual, or application questions.
3. PATTERN MIX FOR THIS BATCH ({batch_size} questions — interleave crisp MCQs with analytical formats so students don't face long-text fatigue):
   - {counts['short_mcq']} Crisp **Testbook-Style Single-Word / Short-Option MCQs** (`question_type`: "mcq"): Sharp 1–2 line stem with 1–4 word options (exact Articles, Years, Chemical Formulas, Units, Terms, Committees, Scientists).
   - {counts['concept_mcq']} Conceptual / Application / Negative-Trap / Sequence MCQs (`question_type`: "mcq"): Include at least 1 "Which of the following is NOT correct?" or "Arrange in correct order/sequence" question when relevant.
   - {counts['statement']} Multi-Statement or "How Many Pairs" Questions (`question_type`: "statement", use " | " delimiter: "Consider the following... | (1) ... | (2) ... | Which of the statements..." OR "Consider the following pairs... | (1) ... | (2) ... | How many of the above pairs are correctly matched?" with options "Only one pair", "Only two pairs", "All three pairs", "None").
   - {counts['matching']} Match-the-Following (`question_type`: "matching", use " | " delimiter for List-I and List-II pairs).
   - {counts['assertion_reason']} Assertion-Reasoning (`question_type`: "statement", use " | " delimiter: "Assertion (A): ... | Reason (R): ... | Choose the correct code:").
4. OPTIONS: Exactly 4 plausible options (A, B, C, D) in both English (`en`) and academic commission-grade Hindi (`hi`, e.g., 'समता', 'अधिनियम', 'संवैधानिक', 'अभिकथन'). NEVER embed A/B/C/D inside `question_text`.
5. CLOSE DISTRACTORS & ANTI-ELIMINATION (CRITICAL):
   - Every wrong option MUST be a plausible NCERT near-miss (swapped Articles, adjacent Committees/Years, reversed cause-effect, or half-true statements).
   - NEVER make the correct option longer or more detailed than the distractors — all 4 options must have similar word length and grammatical structure.
   - NEVER use obvious giveaway words like "always", "never", "completely", "only", or "absolute" in wrong options to make them easy to eliminate.
   - In Statement questions, vary which statements are true/false so the answer rotates evenly across "1 only", "2 only", "Both 1 and 2", and "Neither 1 nor 2".
   - In `distractor_notes`, provide BOTH English (`en`) and academic Hindi (`hi`) explaining the exact NCERT trap behind each wrong option.
6. PRECISION: Use KaTeX `$...$` for formulas/equations. Keep ` | ` pipes clean.
7. ANSWER BALANCE: Distribute `correct_answer` evenly across A, B, C, and D (~25% each, never repeat the same letter consecutively more than twice)."""

    prompt = f"""Source: {ncert_ref} | Subject: {subject}
Generate exactly {batch_size} bilingual questions strictly from the chunks below.

CHUNKS:
{chunk_block}"""

    out, gen_model = call_gemini_json(
        ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"],
        system_inst,
        prompt,
        BatchOutput,
    )
    return out.questions, gen_model


def blind_solve_batch(questions: List[GeneratedQuestion]) -> Tuple[Dict[int, BlindSolveItem], str]:
    """Gate 4: Independent blind solver WITHOUT answer key or explanation."""
    items_text = []
    for idx, q in enumerate(questions):
        opts = "\n".join(f"  {chr(65+i)}) {o.en}" for i, o in enumerate(q.options))
        items_text.append(f"Q{idx}: {q.question_text}\n{opts}")

    system_inst = (
        "You are an independent exam solver. Solve each MCQ carefully using step-by-step "
        "subject knowledge and logical deduction. Return the single best option (A, B, C, or D) and a 1-line reason."
    )
    prompt = "\n\n".join(items_text)
    res, solver_model = call_gemini_json(
        ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"],
        system_inst,
        prompt,
        BlindSolveBatch,
    )
    return {s.idx: s for s in res.solutions}, solver_model


def process_chapter(sb, book_code: str, chapter_no: int) -> None:
    chunks = (
        sb.table("ncert_chunks")
        .select("*")
        .eq("book_code", book_code)
        .eq("chapter_no", chapter_no)
        .order("chunk_index")
        .execute()
        .data
    )
    if not chunks:
        print(f"No chunks found for {book_code} ch {chapter_no}")
        return

    meta = chunks[0]
    chap_slug = f"{book_code}-ch-{chapter_no:02d}"
    chap_rows = sb.table("chapters").select("id, title").eq("slug", chap_slug).execute().data
    if not chap_rows:
        print(f"Chapter row missing for {chap_slug}")
        return
    chapter_id = chap_rows[0]["id"]

    # Skip if questions already exist for this chapter
    existing_q = (
        sb.table("questions").select("id", count="exact").eq("chapter_id", chapter_id).execute()
    )
    if (existing_q.count or 0) > 0:
        print(f"Skipping {chap_slug} — already has {existing_q.count} questions.")
        return

    total_words = sum(c.get("word_count", 0) for c in chunks)
    target_total = max(12, min(48, round(total_words / 180)))
    ncert_ref = f"Class {meta['class_num']} {meta['subject']} ({meta['book_title']}), Ch {chapter_no}"
    print(f"\n[{chap_slug}] {meta['chapter_title']} | Words={total_words} -> Target={target_total} Qs")

    # Fetch up to 3 cross-class synthesis chunks using first chunk's embedding
    cross_chunks = []
    if chunks[0].get("embedding"):
        try:
            cross_chunks = (
                sb.rpc(
                    "search_ncert_chunks",
                    {
                        "query_text": meta["chapter_title"],
                        "query_embedding": chunks[0]["embedding"],
                        "filter_class": None,
                        "filter_subject": meta["subject"],
                        "exclude_book_code": book_code,
                        "match_count": 3,
                    },
                )
                .execute()
                .data
                or []
            )
        except Exception:
            cross_chunks = []

    # Generate in batches of up to 12 Qs
    collected: List[Tuple[GeneratedQuestion, str, Dict]] = []
    batch_num = math.ceil(target_total / 12)
    chunks_per_batch = max(1, math.ceil(len(chunks) / batch_num))

    for b in range(batch_num):
        remaining = target_total - len(collected)
        if remaining <= 0:
            break
        b_size = min(12, remaining)
        b_chunks = chunks[b * chunks_per_batch : (b + 1) * chunks_per_batch]
        if not b_chunks:
            b_chunks = chunks[-chunks_per_batch:]
        valid_ids = {c["chunk_id"] for c in b_chunks + cross_chunks}
        counts = build_pattern_counts(b_size)

        try:
            raw_qs, gen_model = generate_batch(b_chunks, cross_chunks, ncert_ref, meta["subject"], b_size, counts)
            print(f"  Batch {b+1}/{batch_num}: generated {len(raw_qs)} Qs via {gen_model}", flush=True)
        except Exception as exc:
            print(f"  Batch {b+1} generation error: {exc}", flush=True)
            continue

        # Gate 1, 2, 3 (Zero-LLM deterministic checks)
        passed_det: List[GeneratedQuestion] = []
        for q in raw_qs:
            # Gate 1: Citation lock
            if not any(cid in valid_ids for cid in q.cited_chunk_ids):
                continue
            # Gate 2: Distinct 4 options
            opt_texts = {o.en.strip().lower() for o in q.options}
            if len(opt_texts) < 4:
                continue
            # Gate 3: Parity + SymPy
            parity_ok, parity_msg = check_bilingual_parity(q)
            sympy_ok, sympy_msg = check_sympy_expr(q)
            if not parity_ok or not sympy_ok:
                print(f"  Rejected (Gate 3): {parity_msg} | {sympy_msg}", flush=True)
                continue
            passed_det.append(q)

        # Stratified 25% A/B/C/D balancing across the batch
        target_slots = []
        while len(target_slots) < len(passed_det):
            blk = [0, 1, 2, 3]
            random.shuffle(blk)
            target_slots.extend(blk)
        for q, t_slot in zip(passed_det, target_slots):
            balance_options(q, t_slot)

        if not passed_det:
            continue

        # Gate 4: Blind Solver (in 1 batch call)
        solver_model = "unavailable"
        try:
            pro_map, solver_model = blind_solve_batch(passed_det)
            agreed_cnt = sum(1 for i, q in enumerate(passed_det) if pro_map.get(i) and pro_map[i].answer == q.correct_answer)
            print(f"  Batch {b+1}/{batch_num} Blind Solver ({solver_model}): {agreed_cnt}/{len(passed_det)} agreed", flush=True)
        except Exception as exc:
            print(f"  Blind solver error: {exc}", flush=True)
            pro_map = {}

        for idx, q in enumerate(passed_det):
            pro_sol = pro_map.get(idx)
            agreed = bool(pro_sol and pro_sol.answer == q.correct_answer)
            status = "published" if agreed else "draft"
            v_meta = {
                "generator": gen_model,
                "blind_solver": solver_model,
                "blind_solver_answer": pro_sol.answer if pro_sol else None,
                "blind_solver_agreed": agreed,
                "blind_solver_note": pro_sol.note if pro_sol else "unavailable",
            }
            collected.append((q, status, v_meta))

    if not collected:
        print(f"  No questions survived gates for {chap_slug}")
        return

    # Gate 5: Semantic Dedup & 60/40 Practice/Test Split
    embed_inputs = [
        f"{q.question_text} {q.options[ord(q.correct_answer) - 65].en}" for q, _, _ in collected
    ]
    try:
        q_vecs = embed_texts(embed_inputs, dim=768)
    except Exception as exc:
        print(f"  Embedding quota/error fallback (saving without vector dedup): {str(exc)[:100]}", flush=True)
        q_vecs = [None] * len(collected)

    published_indices = [i for i, (_, st, _) in enumerate(collected) if st == "published"]
    test_quota = max(1, round(len(published_indices) * 0.40))
    test_set_indices = set(published_indices[-test_quota:]) if published_indices else set()

    inserted_test_q_ids: List[str] = []
    pub_count = 0
    draft_count = 0

    for i, ((q, status, v_meta), vec) in enumerate(zip(collected, q_vecs)):
        vec_str = format_halfvec(vec) if vec is not None else None
        if vec_str is not None:
            try:
                dups = (
                    sb.rpc(
                        "match_similar_questions",
                        {"query_embedding": vec_str, "similarity_threshold": 0.92, "match_count": 1},
                    )
                    .execute()
                    .data
                )
                if dups:
                    print(f"  Skipped duplicate (sim={dups[0]['similarity']:.3f})", flush=True)
                    continue
            except Exception:
                pass

        usage_scope = "test_only" if i in test_set_indices else "practice_only"
        row_data = {
            "chapter_id": chapter_id,
            "question_type": q.question_type,
            "question_text": q.question_text,
            "question_text_hi": q.question_text_hi,
            "options": [o.model_dump() for o in q.options],
            "correct_answer": q.correct_answer,
            "explanation": q.explanation,
            "explanation_hi": q.explanation_hi,
            "distractor_notes": q.distractor_notes.model_dump(exclude_none=True),
            "subject": meta["subject"],
            "topic": meta["chapter_title"],
            "difficulty": q.difficulty,
            "usage_scope": usage_scope,
            "tags": q.tags + [f"Class {meta['class_num']}", "NCERT"],
            "status": status,
            "ncert_ref": ncert_ref,
            "cited_chunk_ids": q.cited_chunk_ids,
            "bloom_level": q.bloom_level,
            "diagram": q.diagram.model_dump() if q.diagram else None,
            "verification_meta": v_meta,
            "embedding": vec_str,
        }
        res = sb.table("questions").insert(row_data).execute().data
        if res:
            if status == "published":
                pub_count += 1
            else:
                draft_count += 1
            if usage_scope == "test_only" and status == "published":
                inserted_test_q_ids.append(res[0]["id"])

    # Auto-create Chapter Test Set(s) for test_only questions (15-25 Qs per set)
    if inserted_test_q_ids:
        set_size = 20
        for s_idx in range(0, len(inserted_test_q_ids), set_size):
            chunk_ids = inserted_test_q_ids[s_idx : s_idx + set_size]
            set_no = (s_idx // set_size) + 1
            t_slug = slugify(f"{chap_slug}-test-{set_no}")
            t_title = f"Ch {chapter_no} Test Set {set_no}: {meta['chapter_title']}"[:120]
            test_row = (
                sb.table("tests")
                .insert(
                    {
                        "chapter_id": chapter_id,
                        "title": t_title,
                        "slug": t_slug,
                        "instructions": f"NCERT {ncert_ref} — Chapter-wise timed mock test based on official exam pattern and negative marking rules.",
                        "pattern": "standard-4",
                        "duration_minutes": max(10, len(chunk_ids)),
                        "attempt_limit": 3,
                        "positive_marks": 1,
                        "negative_marks": 0.25,
                        "status": "published",
                    }
                )
                .execute()
                .data[0]
            )
            tq_rows = [
                {"test_id": test_row["id"], "question_id": qid, "display_order": idx + 1}
                for idx, qid in enumerate(chunk_ids)
            ]
            sb.table("test_questions").insert(tq_rows).execute()

    print(f"  Done {chap_slug}: {pub_count} published, {draft_count} draft, {len(inserted_test_q_ids)} in Test Set(s).")


def run_pipeline(book_codes: List[str], chapters_filter: Optional[List[int]] = None) -> None:
    sb = get_supabase()
    query = sb.table("ncert_chunks").select("book_code, chapter_no")
    if book_codes:
        query = query.in_("book_code", book_codes)
    if chapters_filter:
        query = query.in_("chapter_no", chapters_filter)
    rows = query.execute().data
    pairs = sorted({(r["book_code"], r["chapter_no"]) for r in rows})
    print(f"Found {len(pairs)} chapter(s) to generate.", flush=True)
    for b_code, c_no in pairs:
        process_chapter(sb, b_code, c_no)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--code", nargs="*", default=[], help="Book codes e.g. keps2")
    parser.add_argument("--chapters", nargs="*", type=int, default=[], help="Chapter numbers e.g. 1 2 3")
    parser.add_argument("--all", action="store_true", help="Generate for all ingested books")
    args = parser.parse_args()
    if not args.all and not args.code:
        parser.error("Specify --code <book_code> or --all")
    run_pipeline(args.code if not args.all else [], args.chapters or None)
