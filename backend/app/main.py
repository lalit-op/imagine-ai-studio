from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import key_manager as km

load_dotenv()
BASE_DIR = Path(__file__).resolve().parents[1]
GENERATED_DIR = Path(os.getenv("GENERATED_DIR", str(BASE_DIR / "generated"))).resolve()
MODEL = os.getenv("OPENAI_IMAGE_MODEL", "gpt-image-2.5-flare")

app = FastAPI(title="Imagine AI Studio API", version="0.1.0")
origins = [x.strip() for x in os.getenv("CORS_ORIGINS", "http://localhost:5173").split(",") if x.strip()]
app.add_middleware(CORSMiddleware, allow_origins=origins, allow_credentials=False,
                   allow_methods=["GET", "POST", "PATCH", "DELETE"], allow_headers=["Content-Type"])
GENERATED_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/generated", StaticFiles(directory=GENERATED_DIR), name="generated")


class KeyInput(BaseModel):
    label: str = Field(default="", max_length=60)
    api_key: str = Field(min_length=20, max_length=300)


class KeyUpdate(BaseModel):
    label: str | None = Field(default=None, max_length=60)
    enabled: bool | None = None


class GenerateInput(BaseModel):
    prompt: str = Field(min_length=3, max_length=32000)
    size: str = Field(default="1024x1024", pattern="^(1024x1024|1024x1536|1536x1024)$")
    quality: str = Field(default="medium", pattern="^(low|medium|high|auto)$")


@app.on_event("startup")
def startup() -> None:
    km.initialize()


@app.get("/api/health")
def health():
    return {"status": "ok", "model": MODEL}


@app.get("/api/keys")
def get_keys():
    return {"keys": km.list_keys(), "max_keys": km.MAX_KEYS}


@app.post("/api/keys")
def create_key(payload: KeyInput):
    try:
        key_id = km.add_key(payload.label, payload.api_key)
        return {"id": key_id, "message": "API key saved encrypted."}
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.patch("/api/keys/{key_id}")
def patch_key(key_id: int, payload: KeyUpdate):
    if not km.update_key(key_id, **payload.model_dump(exclude_unset=True)):
        raise HTTPException(status_code=404, detail="Key not found or no changes supplied.")
    return {"message": "Key updated."}


@app.delete("/api/keys/{key_id}")
def remove_key(key_id: int):
    if not km.delete_key(key_id):
        raise HTTPException(status_code=404, detail="Key not found.")
    return {"message": "Key deleted."}


@app.post("/api/generate")
def generate(payload: GenerateInput):
    try:
        result = km.generate_with_failover(payload.prompt, MODEL, payload.size, payload.quality, GENERATED_DIR)
        return {**result, "url": f"/generated/{result['image']}"}
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.get("/api/history")
def get_history():
    return {"items": [{**item, "url": f"/generated/{item['image_path']}"} for item in km.history()]}
