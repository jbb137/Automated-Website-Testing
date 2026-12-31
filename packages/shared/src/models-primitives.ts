import { z } from 'zod';

export const SiteOutcomeSchema = z.enum(['passed', 'issues_found', 'inconclusive']);
export type SiteOutcome = z.infer<typeof SiteOutcomeSchema>;

export const RedirectHopSchema = z.object({
  fromUrl: z.string().min(1),
  toUrl: z.string().min(1),
  statusCode: z.number().int().min(300).max(399),
});
export type RedirectHop = z.infer<typeof RedirectHopSchema>;

export const FindingClassificationSchema = z.enum([
  'detected_issue',
  'potential_issue',
  'scan_limitation',
  'informational',
  'legacy_unclassified',
]);
export type FindingClassification = z.infer<typeof FindingClassificationSchema>;

export const FindingSeveritySchema = z.enum(['critical', 'high', 'medium', 'low', 'info']);
export type FindingSeverity = z.infer<typeof FindingSeveritySchema>;
