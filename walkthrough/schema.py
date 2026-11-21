"""The walkthrough's shape: SPEC.md "Walkthrough data v2". The pipeline fills it in, the viewer
and the app read it.

Two kinds of class live here, kept apart on purpose:

- **Model-facing drafts** (the `*Draft`, `*Explanation`, `FlowPlan`, `Support`, ... classes) are
  structured-output schemas (W03a.2): each Field description is what the model reads. As in the
  course's graders (W05b.1), reasoning-style fields come before the fields they justify.
- **Stored shapes** (`Ref`, `SymbolNote`, `FileNote`, `FolderNote`, `TourStop`, `Tour`,
  `ModuleSummary`, `WalkthroughIndex`, `WalkthroughPart`) are what walkthrough.json and its parts
  hold. They are filled by code from a draft plus the repo map.

Fields set by code and never shown to a model: every `ref` whose symbol is in the scanner's table,
`module`, `check`, `check_reason`, `kind`, `imports`, `imported_by`, `unresolved`, `lines` and
`sha`. The model names a symbol; code looks it up and fills the ref (check.symbol_ref). A model
may give line numbers only for a symbol the scanner did not find, and code checks them with
check.ref_problem and drops them if they fail. So none of those fields appears in a draft below.
"""
from typing import Literal

from pydantic import BaseModel, Field

SCHEMA_VERSION = 2


# ============================================================================ stored: shared pieces
class Ref(BaseModel):
    """A pointer into the code, filled by code (stored only; models never write a Ref)."""
    file: str
    start_line: int
    end_line: int


class Overview(BaseModel):
    summary: str = Field(description="Three or four plain sentences: what the project does, for whom, "
                                     "and why it exists.")
    stack: list[str] = Field(description="Languages, frameworks and services the code actually uses.")
    how_to_run: list[str] = Field(description="Commands to set up and run it, taken from the README or config "
                                              "files. Empty if the repo does not say.")


class Directory(BaseModel):
    path: str = Field(description="A folder path exactly as the folder notes give it, e.g. 'src/api'.")
    purpose: str = Field(description="One plain line: what lives in this folder.")


class Term(BaseModel):
    """Stored glossary entry. ref is filled by code from the scanner's table, or null."""
    term: str
    meaning: str
    ref: Ref | None = None


class Pointer(BaseModel):
    """Stored first step. ref is filled by code; null when the named code could not be found."""
    task: str
    where: str
    ref: Ref | None = None


# ============================================================================ model-facing drafts
class SymbolDraft(BaseModel):
    name: str = Field(description="The symbol's name exactly as the symbol list gives it (use 'Class.method' "
                                  "for a method). Only name a symbol that is in the list or in the code shown.")
    plain: str = Field(description="One or two plain sentences: what it does and when it runs, for a newcomer.")
    technical: str = Field(description="One short technical sentence: inputs, outputs, side effects.")
    start_line: int | None = Field(default=None, description="Only for a symbol NOT in the symbol list: its first "
                                                             "line, from the numbered code. Otherwise leave empty.")
    end_line: int | None = Field(default=None, description="Only for a symbol NOT in the symbol list: its last "
                                                           "line. Otherwise leave empty.")


class FileExplanation(BaseModel):
    """What one file is for, for someone on their first day."""
    plain: str = Field(description="Two to four plain sentences: what this file is for, why it exists, and how "
                                   "it does its job. Explain any jargon. An everyday comparison only if it "
                                   "genuinely helps.")
    how_it_fits: str = Field(description="One or two sentences: which files use it and which it uses, "
                                         "from the import lists given.")
    technical: str = Field(description="A short technical note for an experienced developer: main types, "
                                       "patterns and libraries, in two or three sentences.")
    symbols: list[SymbolDraft] = Field(description="The symbols a newcomer should understand, most important "
                                                   "first, at most 30. Empty if the file has none.")
    gotchas: list[str] = Field(default_factory=list,
                               description="Surprises a newcomer would trip on, shown by the code. Empty if none.")


class ChunkExplanation(BaseModel):
    """Notes on one part of a long file."""
    plain: str = Field(description="Two or three plain sentences: what this part of the file does.")
    symbols: list[SymbolDraft] = Field(description="The symbols in this part a newcomer should understand, "
                                                   "most important first, at most 15.")


class FileOverview(BaseModel):
    """A whole file's note, written from notes on its parts or from its first lines."""
    plain: str = Field(description="Two to four plain sentences: what this file is for, why it exists, and how "
                                   "it does its job. An everyday comparison only if it genuinely helps.")
    how_it_fits: str = Field(description="One or two sentences on how it connects to the rest of the repo, "
                                         "from what you were given. Empty if nothing shows it.")
    technical: str = Field(description="A short technical note: format, main settings or structure, in two or "
                                       "three sentences.")
    gotchas: list[str] = Field(default_factory=list,
                               description="Surprises a newcomer would trip on, shown by the text. Empty if none.")


class FolderExplanation(BaseModel):
    """What one folder holds."""
    plain: str = Field(description="One to three plain sentences: what this folder is for and what a newcomer "
                                   "finds in it.")
    technical: str = Field(description="One or two technical sentences: how the pieces inside fit together.")


class ModuleExplanation(BaseModel):
    """What one module (a big part of the codebase) is responsible for."""
    plain: str = Field(description="Two to four plain sentences: what this part of the codebase is for, why it "
                                   "exists, and how it works. An everyday comparison only if it genuinely helps.")
    how_it_fits: str = Field(description="One to three sentences: which modules it uses and which use it, from "
                                         "the import counts given. Say so if it stands alone.")
    technical: str = Field(description="A short technical note: main patterns, libraries and data it handles, "
                                       "in two or three sentences.")


class StopDraft(BaseModel):
    """One stop of a module tour: one file."""
    file: str = Field(description="The stop's file path, exactly as given.")
    symbol: str = Field(default="", description="The one symbol from that file's list this stop is about, by name "
                                                "('Class.method' for a method). Empty to mean the file as a whole.")
    title: str = Field(description="Short name for this stop, e.g. 'The login route'.")
    explanation: str = Field(description="Two to four plain sentences: what this code does and why it matters at "
                                         "this point of the tour. Only what the notes show.")
    technical: str = Field(description="One short technical sentence about the same code.")


class ModuleTourDraft(BaseModel):
    """A guided tour through one module, one stop per file, in the order given."""
    summary: str = Field(description="One or two plain sentences: what a newcomer will understand after the tour.")
    stops: list[StopDraft] = Field(description="Exactly one stop per file given, in the same order.")


class ModuleTourFix(BaseModel):
    """Corrected stops for a module tour."""
    stops: list[StopDraft] = Field(description="One corrected stop for each stop that failed, for the same file.")


class FlowStopDraft(BaseModel):
    """One stop of a cross-module tour."""
    title: str = Field(description="Short name for this step, e.g. 'The login route'.")
    explanation: str = Field(description="What happens at this step and why, in two to four plain sentences.")
    technical: str = Field(description="One short technical sentence about the same code.")
    file: str = Field(description="Repo path exactly as the tools show it, e.g. 'agent/tools.py'.")
    symbol: str = Field(default="", description="The function, method or class this step is in, by name as "
                                                "file_info lists it ('Class.method' for a method). Empty if none.")
    start_line: int = Field(description="First line the step relies on, from read_file's numbering.")
    end_line: int = Field(description="Last line the step relies on.")


class FlowDraft(BaseModel):
    """One path data takes through the code, told as a tour."""
    summary: str = Field(description="One plain sentence: the whole path from start to end.")
    stops: list[FlowStopDraft] = Field(description="Four to seven stops, in the order the data moves.")


class FlowRequest(BaseModel):
    title: str = Field(description="The question this tour answers, as a newcomer would ask it.")
    entry_file: str = Field(description="The repo file where the path starts; must be in the repo map.")


class FlowPlan(BaseModel):
    """Which cross-module data flows are worth a tour."""
    reasoning: str = Field(description="Which distinct paths cross modules here, and why each is worth a tour.")
    flows: list[FlowRequest] = Field(description="One flow per genuinely distinct path that crosses modules, "
                                                 "at most 8. Fewer is fine. Never pad.")


class Support(BaseModel):
    """The grounding check's verdict on one claim (W07b citation-check pattern)."""
    reasoning: str = Field(description="Compare the claim with the code before deciding.")
    supported: Literal["yes", "no"]


class TermDraft(BaseModel):
    term: str = Field(description="A word or name from this project's code.")
    meaning: str = Field(description="What it means in this codebase specifically, in plain words.")
    file: str = Field(default="", description="A file where it is defined, from the notes. Empty if none.")
    symbol: str = Field(default="", description="The symbol in that file that defines it, by name. Empty if none.")


class PointerDraft(BaseModel):
    task: str = Field(description="A common first task, e.g. 'Add a new tool to the agent'.")
    where: str = Field(description="Where to make the change and what to copy from, in one or two sentences.")
    file: str = Field(description="The file to start in, from the notes.")
    symbol: str = Field(default="", description="The symbol in that file to start from, by name. Empty for the "
                                                "file as a whole.")


class Assembly(BaseModel):
    """The front-page sections, written from the module and folder notes."""
    overview: Overview
    directories: list[Directory] = Field(description="One entry per top-level folder in the folder notes.")
    glossary: list[TermDraft] = Field(description="Project-specific words a newcomer will see in the code. "
                                                  "Up to 12.")
    first_steps: list[PointerDraft] = Field(description="Three to five common first tasks.")


# ============================================================================ stored: Walkthrough data v2
class SymbolNote(BaseModel):
    name: str
    kind: str = Field(description="The scanner's symbol kind (function, method, class, ...), or 'other' for a "
                                  "symbol the scanner did not find. Set by code.")
    parent: str | None = None
    ref: Ref
    plain: str = ""
    technical: str = ""


class FileNote(BaseModel):
    path: str
    language: str
    kind: str = Field(description="code|doc|config|notebook|data, from the repo map.")
    lines: int
    sha: str
    explained: Literal["full", "summary", "skipped"]
    skip_reason: str | None = None
    plain: str = ""
    how_it_fits: str = ""
    technical: str = ""
    symbols: list[SymbolNote] = Field(default_factory=list)
    imports: list[str] = Field(default_factory=list, description="Repo files this file imports "
                                                                 "(the map's imports_internal).")
    imported_by: list[str] = Field(default_factory=list)
    unresolved: list[dict] = Field(default_factory=list, description="{spec, line, reason} from the map.")
    gotchas: list[str] = Field(default_factory=list)


class FolderNote(BaseModel):
    path: str
    parent: str | None = None
    subfolders: list[str] = Field(default_factory=list)
    files: list[str] = Field(default_factory=list)
    plain: str = ""
    technical: str = ""


class TourStop(BaseModel):
    title: str
    explanation: str
    technical: str = ""
    ref: Ref
    symbol: str | None = Field(default=None, description="The symbol the ref came from, set by code; null when "
                                                         "the ref is the model's or the file's own range.")
    module: str = ""
    check: Literal["passed", "failed", "unchecked"] = "unchecked"
    check_reason: str | None = None


class Tour(BaseModel):
    kind: Literal["module", "flow"]
    module: str | None = None
    title: str
    summary: str = ""
    stops: list[TourStop]
    also_in_module: list[str] = Field(default_factory=list, description="Module tours: the module's files past "
                                                                        "the last stop, in tour order.")


class ModuleSummary(BaseModel):
    module: str
    plain: str = ""
    how_it_fits: str = ""
    technical: str = ""
    entry_files: list[str] = Field(default_factory=list)
    file_count: int = 0
    code_lines: int = 0
    isolated: bool = False
    part: str = Field(description="The part file holding this module's folders, files and tour.")
    tour_stops: int = 0


class FileEdge(BaseModel):
    model_config = {"populate_by_name": True}
    from_: str = Field(alias="from")
    to: str
    external_module: str | None = None


class PartRef(BaseModel):
    module: str
    file: str


class Stats(BaseModel):
    files_explained: int = 0
    files_summarized: int = 0
    files_skipped: int = 0
    folders: int = 0
    modules: int = 0
    module_tours: int = 0
    flows: int = 0
    unsupported_stops: int = 0
    tokens: int = 0
    seconds: float = 0


class GraphNode(BaseModel):
    id: str
    files: int
    code_lines: int
    isolated: bool = False


class GraphEdge(BaseModel):
    model_config = {"populate_by_name": True}
    from_: str = Field(alias="from")
    to: str
    count: int


class Graph(BaseModel):
    nodes: list[GraphNode]
    edges: list[GraphEdge]


class WalkthroughIndex(BaseModel):
    """walkthrough.json in v2."""
    schema_version: Literal[2] = 2
    repo: str
    source: str = ""
    visibility: Literal["public", "private", "unknown"] = "unknown"
    commit: str = ""
    generated_at: str = ""
    model: str = ""
    stats: Stats
    tree: str
    graph: Graph
    overview: Overview
    directories: list[Directory] = Field(default_factory=list)
    glossary: list[Term] = Field(default_factory=list)
    first_steps: list[Pointer] = Field(default_factory=list)
    modules: list[ModuleSummary]
    flows: list[Tour] = Field(default_factory=list)
    unsupported: list[str] = Field(default_factory=list)
    parts: list[PartRef]


class WalkthroughPart(BaseModel):
    """<stem>.part-NNN.json: one module's folders, files and tour."""
    schema_version: Literal[2] = 2
    module: str
    folders: list[FolderNote]
    files: list[FileNote]
    tour: Tour | None = None
    file_edges: list[FileEdge] = Field(default_factory=list)
