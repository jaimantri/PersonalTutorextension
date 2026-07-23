"""Pydantic models for the Tutor API."""

from typing import Literal

from pydantic import BaseModel, Field


class ChatTurn(BaseModel):
    """One prior turn of the follow-up conversation."""

    role: Literal["user", "assistant"]
    content: str


class ExplainRequest(BaseModel):
    """A request to explain (or solve) a highlighted piece of content."""

    source: str = Field(..., description="Where the request came from: 'vscode' or 'chrome'")
    selection: str = Field(..., min_length=1, description="The highlighted code or text")
    language: str = Field(default="", description="Programming language, if known (VS Code)")
    context: str = Field(default="", description="Surrounding code/text for extra context")
    page_title: str = Field(default="", description="Web page title (Chrome)")
    page_url: str = Field(default="", description="Web page URL (Chrome)")
    depth: Literal["quick", "learn", "deep"] = Field(
        default="learn", description="How deep the explanation should go"
    )
    history: list[ChatTurn] = Field(
        default_factory=list,
        description="Prior conversation turns (first explanation + follow-ups)",
    )
    question: str = Field(
        default="", description="A follow-up question about the explanation, if any"
    )


# --- knowledge map ---


class ExtractRequest(BaseModel):
    """Ask the tutor to propose concepts for an explanation the user wants to save."""

    selection: str = Field(default="", description="The originally highlighted content")
    explanation: str = Field(..., min_length=1, description="The explanation markdown")
    source: str = Field(default="", description="'vscode' or 'chrome'")


class ConceptProposal(BaseModel):
    name: str
    summary: str = ""
    taught: bool = Field(
        default=True,
        description="False for a prerequisite that was mentioned but not explained (ghost node)",
    )
    existing: bool = Field(default=False, description="Already on the user's map")


class EdgeProposal(BaseModel):
    source: str
    target: str
    relation: Literal["prerequisite-of", "related-to"] = "related-to"


class MapProposal(BaseModel):
    concepts: list[ConceptProposal] = []
    edges: list[EdgeProposal] = []


class SaveMapRequest(MapProposal):
    """The user-approved proposal plus the explanation it came from."""

    selection: str = ""
    explanation: str = ""
    source: str = ""
