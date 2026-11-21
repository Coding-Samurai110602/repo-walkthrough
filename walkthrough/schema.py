"""The walkthrough's shape. The pipeline fills it in, the viewer renders it.

These double as structured-output schemas (W03a.2): each Field description is
what the model reads, so write them for the model. As in the course's graders
(W05b.1), reasoning-style fields come before the fields they justify.
"""
from typing import Literal

from pydantic import BaseModel, Field


class Ref(BaseModel):
    """A pointer into the code. Every claim the walkthrough makes carries one."""
    file: str = Field(description="Repo path exactly as the tools show it, e.g. 'agent/tools.py'.")
    start_line: int = Field(description="First line the claim relies on, from read_file's numbering.")
    end_line: int = Field(description="Last line the claim relies on.")


class Symbol(BaseModel):
    name: str = Field(description="Function, class or constant name as written in the code.")
    explanation: str = Field(description="One or two plain sentences: what it does and when it runs.")
    ref: Ref


class FileNote(BaseModel):
    path: str
    purpose: str = Field(description="One sentence a newcomer can act on: why this file exists.")
    key_symbols: list[Symbol] = Field(description="The two to five symbols a newcomer should know first.")


class ModuleExplanation(BaseModel):
    """What one module is for, written for someone on their first day."""
    purpose: str = Field(description="Two or three sentences: what this part of the codebase is responsible for.")
    how_it_fits: str = Field(description="How it connects to the modules it uses and that use it, from the repo map.")
    files: list[FileNote]
    gotchas: list[str] = Field(default_factory=list,
                               description="Surprises a newcomer would trip on, each tied to a file. Empty if none.")


# ModuleExplanation above is what the explainer's structured-output call fills. Which
# module it describes is not the model's to say: a model once wrote "root" for the
# scanner's "(root)", and the viewer could not match the note to its map node. So, as
# with Stop and TourStop below, the stored shape extends the model-facing one, and the
# pipeline sets `module` from the module id it gave the worker.
class ModuleNote(ModuleExplanation):
    """A module's notes as stored in walkthrough.json, with the module id filled in by code."""
    module: str = Field(description="The module id from the repo map (scan.py's module ids, e.g. '(root)'), "
                                    "set by the pipeline from the module it explained, never by a model.")


class Stop(BaseModel):
    title: str = Field(description="Short name for this step, e.g. 'The login route'.")
    explanation: str = Field(description="What happens at this step and why, in two to four sentences.")
    ref: Ref


class Flow(BaseModel):
    """One path data takes through the code, told as a tour."""
    title: str = Field(description="Phrased as a question a newcomer asks, e.g. 'What happens when a user logs in?'")
    summary: str = Field(description="One sentence overview of the whole path.")
    stops: list[Stop] = Field(description="Three to seven stops, in the order the data moves.")


# Stop and Flow above are what the tracer model fills (structured output). The
# stop's module is not the model's to choose: the pipeline sets it from
# scan.module_of() on the stop's ref file. So the stored shape extends the
# model-facing one instead of adding `module` to Stop, which keeps it out of
# the schema the model is shown. The same holds for `check`, set from the
# grounding check's per-stop result.
class TourStop(Stop):
    module: str = Field(default="", description="The repo-map module of ref.file, set by the scanner's "
                                                "module_of(), never by a model. Empty if unknown.")
    check: Literal["passed", "failed", "unchecked"] = Field(
        default="unchecked", description="The grounding check's result for this stop after the retry, set "
                                         "by check.py, never by a model. 'unchecked' means the checker "
                                         "returned no verdict, which is not evidence against the stop.")


class Tour(Flow):
    """A checked flow as stored in walkthrough.json, with each stop's module and check result filled in."""
    stops: list[TourStop] = Field(description="The flow's stops, in the order the data moves.")


class Term(BaseModel):
    term: str
    meaning: str = Field(description="What it means in this codebase specifically.")
    ref: Ref | None = None


class Pointer(BaseModel):
    task: str = Field(description="A common first task, e.g. 'Add a new tool to the agent'.")
    where: str = Field(description="Where to make the change and what to copy from, in one or two sentences.")
    ref: Ref


class Overview(BaseModel):
    summary: str = Field(description="Three or four sentences: what the project does and for whom.")
    stack: list[str] = Field(description="Languages, frameworks and services the code actually uses.")
    how_to_run: list[str] = Field(description="Commands to set up and run it, taken from the README or config "
                                              "files. Empty if the repo does not say.")


class Directory(BaseModel):
    path: str
    purpose: str = Field(description="One line: what lives in this folder.")


class Assembly(BaseModel):
    """The sections the assembler writes from the module notes and flows."""
    overview: Overview
    directories: list[Directory]
    glossary: list[Term] = Field(description="Project-specific words a newcomer will see in the code. Up to 12.")
    first_steps: list[Pointer] = Field(description="Three to five common first tasks.")


class FlowRequest(BaseModel):
    title: str = Field(description="The question this tour answers.")
    entry_file: str = Field(description="The repo file where the path starts; must be in the repo map.")


class FlowPlan(BaseModel):
    """Which data flows are worth a tour."""
    reasoning: str = Field(description="Why these flows show a newcomer how the system works.")
    flows: list[FlowRequest] = Field(description="Two or three flows, each starting at an entry point.")


class Support(BaseModel):
    """The grounding check's verdict on one claim (W07b citation-check pattern)."""
    reasoning: str = Field(description="Compare the claim with the code before deciding.")
    supported: Literal["yes", "no"]


class Walkthrough(BaseModel):
    repo: str
    source: str = Field(default="", description="The GitHub repo as 'owner/repo', from the CLI or the "
                                                "repo's origin remote. Empty if not on GitHub.")
    visibility: Literal["public", "private", "unknown"] = Field(
        default="unknown", description="Whether the repo is public; a private repo's walkthrough "
                                       "must not go to public hosting.")
    commit: str = ""
    generated_at: str = ""
    tree: str
    graph: dict = Field(description="Modules and edges from the scanner, for the map view.")
    overview: Overview
    directories: list[Directory]
    modules: list[ModuleNote]
    flows: list[Tour]
    glossary: list[Term]
    first_steps: list[Pointer]
    unsupported: list[str] = Field(default_factory=list,
                                   description="Claims that failed the grounding check after one retry.")
