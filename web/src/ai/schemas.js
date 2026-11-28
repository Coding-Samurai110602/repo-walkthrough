// JSON Schema for structured output from the Studio generation pipeline.
// Port of walkthrough/schema.py's model-facing drafts to Firebase AI Logic's responseSchema format.
// Every schema uses responseMimeType: "application/json" plus responseSchema from firebase/ai.
// A response that does not parse or validate is a failed call, not a failed claim (W07b rule).
//
// These are plain JSON Schema objects; pass them as responseSchema in generationConfig.
// For on-device: pass the same objects as responseConstraint in onDeviceParams.promptOptions.
// SPEC.md "Verified SDK facts": cloud uses generationConfig.responseSchema;
//                                on-device uses onDeviceParams.promptOptions.responseConstraint.

// ---------------------------------------------------------------- shared pieces

const symbolSchema = {
  type: "object",
  properties: {
    name: {
      type: "string",
      description: "The symbol's name exactly as the symbol list gives it ('Class.method' for a method). Only name a symbol that is in the list or in the code shown.",
    },
    plain: {
      type: "string",
      description: "One or two plain sentences: what it does and when it runs, for a newcomer.",
    },
    technical: {
      type: "string",
      description: "One short technical sentence: inputs, outputs, side effects.",
    },
    start_line: {
      type: "integer",
      description: "Only for a symbol NOT in the symbol list: its first line, from the numbered code. Otherwise omit.",
    },
    end_line: {
      type: "integer",
      description: "Only for a symbol NOT in the symbol list: its last line. Otherwise omit.",
    },
  },
  required: ["name", "plain", "technical"],
};

// ---------------------------------------------------------------- exported schemas

/**
 * FileExplanationSchema — full explanation for a code file.
 * Maps to walkthrough/schema.py FileExplanation.
 */
export const FileExplanationSchema = {
  type: "object",
  properties: {
    plain: {
      type: "string",
      description: "Two to four plain sentences: what this file is for, why it exists, and how it does its job. Explain any jargon. An everyday comparison only if it genuinely helps.",
    },
    how_it_fits: {
      type: "string",
      description: "One or two sentences: which files use it and which it uses, from the import lists given.",
    },
    technical: {
      type: "string",
      description: "A short technical note for an experienced developer: main types, patterns and libraries, in two or three sentences.",
    },
    symbols: {
      type: "array",
      items: symbolSchema,
      description: "The symbols a newcomer should understand, most important first, at most 30. Empty if the file has none.",
    },
    gotchas: {
      type: "array",
      items: { type: "string" },
      description: "Surprises a newcomer would trip on, shown by the code. Empty if none.",
    },
  },
  required: ["plain", "how_it_fits", "technical", "symbols", "gotchas"],
};

/**
 * ChunkExplanationSchema — notes on one part of a long file.
 * Maps to walkthrough/schema.py ChunkExplanation.
 */
export const ChunkExplanationSchema = {
  type: "object",
  properties: {
    plain: {
      type: "string",
      description: "Two or three plain sentences: what this part of the file does.",
    },
    symbols: {
      type: "array",
      items: symbolSchema,
      description: "The symbols in this part a newcomer should understand, most important first, at most 15.",
    },
  },
  required: ["plain", "symbols"],
};

/**
 * SummarySchema — for doc/config/notebook files. Maps to walkthrough/schema.py FileOverview.
 */
export const SummarySchema = {
  type: "object",
  properties: {
    plain: {
      type: "string",
      description: "Two to four plain sentences: what this file is for, why it exists, and how it does its job.",
    },
    technical: {
      type: "string",
      description: "A short technical note: format, main settings or structure, in two or three sentences.",
    },
  },
  required: ["plain", "technical"],
};

/**
 * FolderSchema — folder description. Maps to walkthrough/schema.py FolderExplanation.
 */
export const FolderSchema = {
  type: "object",
  properties: {
    plain: {
      type: "string",
      description: "One to three plain sentences: what this folder is for and what a newcomer finds in it.",
    },
    technical: {
      type: "string",
      description: "One or two technical sentences: how the pieces inside fit together.",
    },
  },
  required: ["plain", "technical"],
};

/**
 * ModuleSchema — module description. Maps to walkthrough/schema.py ModuleExplanation.
 */
export const ModuleSchema = {
  type: "object",
  properties: {
    plain: {
      type: "string",
      description: "Two to four plain sentences: what this part of the codebase is for, why it exists, and how it works.",
    },
    how_it_fits: {
      type: "string",
      description: "One to three sentences: which modules it uses and which use it, from the import counts given. Say so if it stands alone.",
    },
    technical: {
      type: "string",
      description: "A short technical note: main patterns, libraries and data it handles, in two or three sentences.",
    },
  },
  required: ["plain", "how_it_fits", "technical"],
};

const stopSchema = {
  type: "object",
  properties: {
    file: {
      type: "string",
      description: "The stop's file path, exactly as given.",
    },
    symbol: {
      type: "string",
      description: "The one symbol from that file's list this stop is about, by name. Empty to mean the file as a whole.",
    },
    title: {
      type: "string",
      description: "Short name for this stop, e.g. 'The login route'.",
    },
    explanation: {
      type: "string",
      description: "Two to four plain sentences: what this code does and why it matters at this point of the tour. Only what the notes show.",
    },
    technical: {
      type: "string",
      description: "One short technical sentence about the same code.",
    },
  },
  required: ["file", "symbol", "title", "explanation", "technical"],
};

/**
 * TourSchema — guided tour through a module. Maps to walkthrough/schema.py ModuleTourDraft.
 */
export const TourSchema = {
  type: "object",
  properties: {
    stops: {
      type: "array",
      items: stopSchema,
      description: "Exactly one stop per file given, in the same order.",
    },
  },
  required: ["stops"],
};

/**
 * TourFixSchema — corrected stops for failed checks. Maps to walkthrough/schema.py ModuleTourFix.
 */
export const TourFixSchema = {
  type: "object",
  properties: {
    stops: {
      type: "array",
      items: stopSchema,
      description: "One corrected stop for each stop that failed, for the same file.",
    },
  },
  required: ["stops"],
};

/**
 * StopCheckSchema — the grounding check's verdict on one stop. Maps to walkthrough/schema.py Support.
 * Reasoning comes before the verdict (W05b.1 pattern: reason before verdict).
 */
export const StopCheckSchema = {
  type: "object",
  properties: {
    reasoning: {
      type: "string",
      description: "Compare the claim with the code before deciding.",
    },
    supported: {
      type: "boolean",
      description: "True if the code supports the claim; false if it does not or is about something else.",
    },
  },
  required: ["reasoning", "supported"],
};

/**
 * AssembleSchema — front-page content. Maps to walkthrough/schema.py Assembly.
 */
export const AssembleSchema = {
  type: "object",
  properties: {
    overview: {
      type: "object",
      properties: {
        summary: {
          type: "string",
          description: "Three or four plain sentences: what the project does, for whom, and why it exists.",
        },
        stack: {
          type: "array",
          items: { type: "string" },
          description: "Languages, frameworks and services the code actually uses.",
        },
        how_to_run: {
          type: "array",
          items: { type: "string" },
          description: "Commands to set up and run it, taken from the README or config files. Empty if the repo does not say.",
        },
      },
      required: ["summary", "stack", "how_to_run"],
    },
    glossary: {
      type: "array",
      items: {
        type: "object",
        properties: {
          term: { type: "string", description: "A word or name from this project's code." },
          definition: { type: "string", description: "What it means in this codebase specifically, in plain words." },
          file: { type: "string", description: "A file where it is defined, from the notes. Empty if none." },
          symbol: { type: "string", description: "The symbol in that file that defines it, by name. Empty if none." },
        },
        required: ["term", "definition"],
      },
      description: "Project-specific words a newcomer will see in the code. Up to 12.",
    },
    first_steps: {
      type: "array",
      items: {
        type: "object",
        properties: {
          task: { type: "string", description: "A common first task, e.g. 'Add a new tool to the agent'." },
          where: { type: "string", description: "Where to make the change and what to copy from, in one or two sentences." },
          file: { type: "string", description: "The file to start in, from the notes." },
          symbol: { type: "string", description: "The symbol in that file to start from, by name. Empty for the file as a whole." },
        },
        required: ["task", "where", "file"],
      },
      description: "Three to five common first tasks.",
    },
  },
  required: ["overview", "glossary", "first_steps"],
};

// ---------------------------------------------------------------- flows (cross-module tours)

/**
 * FlowPlanSchema — which cross-module paths get a tour. Maps to walkthrough/schema.py FlowPlan.
 * Reasoning comes before the list (W05b.1 pattern). Code keeps the cap (MAX_FLOWS) and drops
 * entries whose entry_file is not in the map.
 */
export const FlowPlanSchema = {
  type: "object",
  properties: {
    reasoning: {
      type: "string",
      description: "Which distinct paths cross modules here, and why each is worth a tour.",
    },
    flows: {
      type: "array",
      description: "One flow per genuinely distinct path that crosses modules, at most 8. Fewer is fine. Never pad.",
      items: {
        type: "object",
        properties: {
          title: { type: "string", description: "The question this tour answers, as a newcomer would ask it." },
          entry_file: { type: "string", description: "The repo file where the path starts; must be in the repo map." },
        },
        required: ["title", "entry_file"],
      },
    },
  },
  required: ["reasoning", "flows"],
};

/**
 * FlowDraftSchema — one traced path, told as a tour. Maps to walkthrough/schema.py FlowDraft and
 * FlowStopDraft. Refs are filled by code: the symbol from the scanner's table when it is there,
 * else the tracer's own lines, checked against the file's length (symbolRef in generate.js).
 */
export const FlowDraftSchema = {
  type: "object",
  properties: {
    summary: { type: "string", description: "One plain sentence: the whole path from start to end." },
    stops: {
      type: "array",
      description: "Four to seven stops, in the order the data moves.",
      items: {
        type: "object",
        properties: {
          title: { type: "string", description: "Short name for this step, e.g. 'The login route'." },
          explanation: { type: "string", description: "What happens at this step and why, in two to four plain sentences." },
          technical: { type: "string", description: "One short technical sentence about the same code." },
          file: { type: "string", description: "Repo path exactly as the tools show it, e.g. 'agent/tools.py'." },
          symbol: { type: "string", description: "The function, method or class this step is in, by name as file_info lists it ('Class.method' for a method). Empty if none." },
          start_line: { type: "integer", description: "First line the step relies on, from read_file's numbering." },
          end_line: { type: "integer", description: "Last line the step relies on." },
        },
        required: ["title", "explanation", "technical", "file", "symbol", "start_line", "end_line"],
      },
    },
  },
  required: ["summary", "stops"],
};
