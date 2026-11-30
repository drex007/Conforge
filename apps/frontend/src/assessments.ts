import {
  releaseAssessmentSchema,
  type ReleaseAssessment,
  type ReleaseFinding,
  type SourceCoverage,
} from "@conforge/contracts";

export type { ReleaseAssessment, ReleaseFinding, SourceCoverage };

export function parseReleaseAssessment(value: unknown): ReleaseAssessment {
  const assessment = releaseAssessmentSchema.safeParse(value);

  if (!assessment.success) {
    throw new Error("The Conforge API returned an invalid release assessment");
  }

  return assessment.data;
}
