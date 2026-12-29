import { z } from 'zod';

export const RedirectHopSchema = z.object({
  fromUrl: z.string().min(1),
  toUrl: z.string().min(1),
  statusCode: z.number().int().min(300).max(399),
});
export type RedirectHop = z.infer<typeof RedirectHopSchema>;
