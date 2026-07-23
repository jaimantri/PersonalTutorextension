"""Tutor backend — FastAPI app: POST /explain (SSE stream) + the knowledge map."""

import json
import os

from dotenv import load_dotenv

load_dotenv()

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse

import store
from llm import ProviderError, choose_tier, stream_explanation
from mapping import extract_proposal
from models import ExplainRequest, ExtractRequest, MapProposal, SaveMapRequest
from prompt import SYSTEM_PROMPT, build_messages

app = FastAPI(title="Tutor API", version="0.1.0")

store.init_db()

# The API is called from a VS Code extension host and a Chrome extension page,
# both effectively local clients — allow any origin.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
async def health() -> dict:
    return {"status": "ok"}


@app.post("/explain")
async def explain(request: ExplainRequest) -> StreamingResponse:
    """Stream a six-section explanation as Server-Sent Events.

    Events:
      data: {"text": "..."}   — a chunk of explanation markdown
      event: done             — the explanation is complete
      event: error            — something failed; data has {"message": "..."}
    """

    tier = choose_tier(request)

    async def event_stream():
        try:
            async for chunk in stream_explanation(SYSTEM_PROMPT, build_messages(request), tier):
                yield f"data: {json.dumps({'text': chunk})}\n\n"
            yield "event: done\ndata: {}\n\n"
        except Exception as err:  # surfaced to the client as an SSE error event
            yield f"event: error\ndata: {json.dumps({'message': str(err)})}\n\n"

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


# --- knowledge map ---


@app.post("/map/extract")
async def map_extract(request: ExtractRequest) -> MapProposal:
    """Propose concepts + edges for an explanation the user wants to save."""
    try:
        return await extract_proposal(request, store.existing_concept_names())
    except ProviderError as err:
        raise HTTPException(status_code=502, detail=str(err))


@app.post("/map/save")
async def map_save(request: SaveMapRequest) -> dict:
    """Persist a user-approved proposal."""
    result = store.save_approved(
        concepts=[c.model_dump() for c in request.concepts],
        edges=[e.model_dump() for e in request.edges],
        source=request.source,
        selection=request.selection,
        explanation=request.explanation,
    )
    return result


@app.get("/map/data")
async def map_data() -> dict:
    return store.graph_data()


@app.get("/map/concepts/{concept_id}")
async def map_concept(concept_id: int) -> dict:
    detail = store.concept_detail(concept_id)
    if detail is None:
        raise HTTPException(status_code=404, detail="No such concept")
    return detail


@app.delete("/map/concepts/{concept_id}")
async def map_delete_concept(concept_id: int) -> dict:
    if not store.delete_concept(concept_id):
        raise HTTPException(status_code=404, detail="No such concept")
    return {"deleted": concept_id}


@app.get("/map")
async def map_page() -> FileResponse:
    return FileResponse(
        os.path.join(os.path.dirname(__file__), "static", "map.html"), media_type="text/html"
    )
