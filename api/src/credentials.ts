import { z } from "zod";

export const credentials = z.strictObject({
  email: z.email().max(320).transform((value) => value.toLowerCase()),
  password: z.string().min(10).max(72).refine((value) => {
    const bytes = Buffer.from(value, "utf8");
    return Array.from(value).length >= 10 && bytes.length <= 72 && bytes.toString("utf8") === value;
  }),
});
