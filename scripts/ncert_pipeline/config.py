"""Shared configuration, multi-key Gemini rotation, and Supabase client for NCERT pipeline."""

import os
import time
from pathlib import Path
from typing import List, Optional
from dotenv import load_dotenv
from google import genai
from google.genai import types
from supabase import create_client, Client

ROOT_DIR = Path(__file__).resolve().parents[2]
load_dotenv(ROOT_DIR / ".env")

NCERT_DIR = Path(os.getenv("NCERT_DIR", r"D:\NCERT"))
INDEX_CSV = NCERT_DIR / "index.csv"

SUPABASE_URL = os.getenv("SUPABASE_URL") or os.getenv("VITE_SUPABASE_URL")
SUPABASE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY")

if not SUPABASE_URL or not SUPABASE_KEY:
    raise RuntimeError("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env")


def get_supabase() -> Client:
    return create_client(SUPABASE_URL, SUPABASE_KEY)


class GeminiKeyPool:
    """Round-robin pool across multiple Google AI Studio API keys with 429 cooldown."""

    def __init__(self) -> None:
        raw = os.getenv("GEMINI_API_KEYS", "")
        keys = [k.strip() for k in raw.split(",") if k.strip()]
        fallback = (os.getenv("VITE_GEMINI_API_KEY") or "").strip()
        if fallback and fallback not in keys:
            keys.append(fallback)
        if not keys:
            raise RuntimeError("No Gemini API keys found in GEMINI_API_KEYS or VITE_GEMINI_API_KEY")
        self.keys = keys
        self.clients = [
            genai.Client(api_key=k, http_options=types.HttpOptions(timeout=45_000))
            for k in keys
        ]
        self.cooldown_until = [0.0] * len(keys)
        self.idx = 0

    def next_client(self) -> genai.Client:
        now = time.time()
        for _ in range(len(self.clients)):
            i = self.idx % len(self.clients)
            self.idx += 1
            if self.cooldown_until[i] <= now:
                return self.clients[i]
        active = [t for t in self.cooldown_until if t != float("inf")]
        if not active:
            raise RuntimeError("All Gemini API keys are disabled/suspended.")
        soonest = min(active)
        sleep_s = max(1.0, soonest - now)
        time.sleep(sleep_s)
        best_i = self.cooldown_until.index(soonest)
        return self.clients[best_i]

    def mark_rate_limited(self, client: genai.Client, seconds: float = 35.0) -> None:
        try:
            i = self.clients.index(client)
            self.cooldown_until[i] = time.time() + seconds
        except ValueError:
            pass

    def mark_dead(self, client: genai.Client, reason: str = "") -> None:
        try:
            i = self.clients.index(client)
            self.cooldown_until[i] = float("inf")
            print(f"[KeyPool] Disabled key #{i + 1} permanently ({reason[:80]})")
        except ValueError:
            pass


KEY_POOL = GeminiKeyPool()

EMBED_MODELS = ["gemini-embedding-001"]


def embed_texts(texts: List[str], dim: int = 768) -> List[List[float]]:
    """Embed a batch of texts into 768-dim vectors using Gemini Embedding API."""
    if not texts:
        return []
    last_err: Optional[Exception] = None
    for model_name in EMBED_MODELS:
        for attempt in range(len(KEY_POOL.clients) * 2):
            client = KEY_POOL.next_client()
            try:
                resp = client.models.embed_content(
                    model=model_name,
                    contents=texts,
                    config=types.EmbedContentConfig(output_dimensionality=dim),
                )
                return [e.values for e in resp.embeddings]
            except Exception as exc:
                last_err = exc
                msg = str(exc).lower()
                if any(tok in msg for tok in ("403", "401", "permission_denied", "unauthenticated", "suspended", "api_key_invalid", "account_state_invalid")):
                    KEY_POOL.mark_dead(client, str(exc))
                    continue
                if "429" in msg or "quota" in msg or "resource_exhausted" in msg:
                    KEY_POOL.mark_rate_limited(client, 30.0)
                    continue
                if "404" in msg or "not found" in msg:
                    break  # Try next model name
                time.sleep(2.0)
    raise RuntimeError(f"Embedding failed after retries: {last_err}")


def format_halfvec(vec: List[float]) -> str:
    """Format float list as pgvector string literal."""
    return "[" + ",".join(f"{x:.6f}" for x in vec) + "]"
