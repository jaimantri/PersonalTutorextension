"""Concept extraction for the knowledge map.

One cheap (fast-tier) LLM call turns an approved explanation into a small
set of concept nodes and edges, reusing the user's existing concept names
so the map doesn't accumulate duplicates.
"""

import json

from llm import ProviderError, complete
from models import ConceptProposal, ExtractRequest, MapProposal

EXTRACT_SYSTEM = """\
You maintain a learner's personal knowledge graph. Given an explanation the learner
chose to save, extract the concepts it covers.

Respond with ONLY a JSON object, no prose, no code fences:
{
  "concepts": [
    {"name": "Short Title-Case Name", "summary": "One plain-English sentence.", "taught": true}
  ],
  "edges": [
    {"source": "Concept A", "target": "Concept B", "relation": "prerequisite-of"}
  ]
}

Rules:
- 2 to 5 concepts. Names are short (1-4 words), Title Case, timeless topic names —
  never sentences, questions, or references to "this code"/"the problem".
- "taught": true if the explanation actually explains the concept; false if the
  concept is only a prerequisite that was mentioned or assumed (these become
  "gap" nodes on the learner's map).
- If a concept matches one in EXISTING CONCEPTS, reuse that EXACT name string.
- Edges only between concept names present in your "concepts" list or in
  EXISTING CONCEPTS. "prerequisite-of": source must be understood before target.
  "related-to": mutually illuminating. 1-6 edges, only meaningful ones.
- Prefer specific concepts linked to a broader one (e.g. "Tail Recursion"
  prerequisite "Recursion") over a single vague node.
"""


def _build_user_message(req: ExtractRequest, existing: list[str]) -> str:
    parts = []
    if existing:
        parts.append("EXISTING CONCEPTS (reuse exact names when the same topic):")
        parts.append("\n".join(f"- {name}" for name in existing[:200]))
    else:
        parts.append("EXISTING CONCEPTS: (none yet)")
    if req.selection.strip():
        parts.append("--- WHAT THE LEARNER HIGHLIGHTED ---")
        parts.append(req.selection[:2000])
    parts.append("--- THE SAVED EXPLANATION ---")
    parts.append(req.explanation[:8000])
    return "\n\n".join(parts)


def _parse_json_object(text: str) -> dict:
    """Parse the model output tolerantly: strip fences, isolate the outer {...}."""
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = cleaned.split("\n", 1)[-1]
        if cleaned.rstrip().endswith("```"):
            cleaned = cleaned.rstrip()[:-3]
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start == -1 or end <= start:
        raise ProviderError("Concept extraction returned no JSON object.")
    return json.loads(cleaned[start : end + 1])


async def extract_proposal(req: ExtractRequest, existing: list[str]) -> MapProposal:
    raw = await complete(
        EXTRACT_SYSTEM,
        [{"role": "user", "content": _build_user_message(req, existing)}],
        tier="fast",
    )
    try:
        data = _parse_json_object(raw)
        proposal = MapProposal.model_validate(data)
    except (json.JSONDecodeError, ValueError) as err:
        raise ProviderError(f"Concept extraction produced invalid JSON: {err}") from err

    existing_lower = {name.lower() for name in existing}
    seen: set[str] = set()
    concepts: list[ConceptProposal] = []
    for concept in proposal.concepts:
        name = concept.name.strip()
        if not name or name.lower() in seen:
            continue
        seen.add(name.lower())
        concept.name = name
        concept.existing = name.lower() in existing_lower
        concepts.append(concept)
    proposal.concepts = concepts

    valid_names = seen | existing_lower
    proposal.edges = [
        edge
        for edge in proposal.edges
        if edge.source.strip().lower() in valid_names
        and edge.target.strip().lower() in valid_names
        and edge.source.strip().lower() != edge.target.strip().lower()
    ]
    return proposal
