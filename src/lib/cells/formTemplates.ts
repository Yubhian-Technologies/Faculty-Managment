import type { AutoKey, FormField, ThemeKey } from "./registration";

// Starting points for a registration form, like the template gallery of a form builder. Pure data: choosing one only fills the
// builder, which the coordinator then changes freely.

export interface FormTemplate {
  key: string;
  label: string;
  blurb: string;
  theme: ThemeKey;
  title: string;
  description: string;
  autoFields: AutoKey[];
  fields: FormField[];
}

const q = (id: string, label: string, type: FormField["type"], extra: Partial<FormField> = {}): FormField => ({ id, label, type, required: false, ...extra });

export const FORM_TEMPLATES: FormTemplate[] = [
  { key: "blank", label: "Blank Form", blurb: "Start from nothing", theme: "indigo", title: "", description: "", autoFields: ["name", "email", "regdNo", "branch", "year", "mobile"], fields: [] },
  {
    key: "event", label: "Event Registration", blurb: "Details and how they heard", theme: "indigo", title: "Event Registration",
    description: "Register your seat. Your details are filled in from your student record.", autoFields: ["name", "email", "regdNo", "branch", "year", "mobile"],
    fields: [
      q("e1", "How did you hear about this event?", "RADIO", { required: true, options: ["Friends", "Poster or banner", "Social media", "Faculty"] }),
      q("e2", "Anything we should know (food, accessibility)?", "PARAGRAPH", { description: "Optional" }),
    ],
  },
  {
    key: "rsvp", label: "RSVP", blurb: "Yes, no or maybe", theme: "teal", title: "RSVP", description: "Let us know if you can make it.", autoFields: ["name", "email"],
    fields: [q("r1", "Will you attend?", "RADIO", { required: true, options: ["Yes", "No", "Maybe"] }), q("r2", "Number of guests", "TEXT", { description: "Leave blank if none" })],
  },
  {
    key: "team", label: "Team Registration", blurb: "For hackathons and contests", theme: "amber", title: "Team Registration", description: "One member registers the team.", autoFields: ["name", "email", "regdNo", "branch", "year", "mobile"],
    fields: [
      q("t1", "Team name", "TEXT", { required: true }), q("t2", "Team size", "RADIO", { required: true, options: ["1", "2", "3", "4"] }),
      q("t3", "Regd. numbers of the other members", "PARAGRAPH", { description: "One per line" }),
    ],
  },
  {
    key: "tshirt", label: "T-Shirt Sign Up", blurb: "Collect sizes", theme: "rose", title: "T-Shirt Sign Up", description: "Choose your size.", autoFields: ["name", "regdNo", "branch", "year"],
    fields: [q("s1", "T-shirt size", "RADIO", { required: true, options: ["S", "M", "L", "XL", "XXL"] })],
  },
  {
    key: "feedback", label: "Feedback", blurb: "Rate and comment", theme: "green", title: "Event Feedback", description: "Tell us how it went.", autoFields: ["name", "email"],
    fields: [
      q("f1", "How was the event overall?", "SCALE", { required: true, scaleMax: 5, lowLabel: "Poor", highLabel: "Excellent" }),
      q("f2", "What worked well?", "PARAGRAPH"), q("f3", "What can we improve?", "PARAGRAPH"),
    ],
  },
];
