import { z } from "zod";
import { GYM_NAME_MAX } from "./rules";

/** Крок тренажерів: сегмент 5 / 10 кг або своє значення. */
export const MACHINE_STEP_PRESETS = [5, 10] as const;
/** Межі власного кроку, кг (numeric(4,2) у базі). */
export const MACHINE_STEP_LIMITS = { min: 0.5, max: 50 } as const;

/** Повідомлення — коди errors.*. */
export const gymNameSchema = z
  .string()
  .trim()
  .min(1, "gymNameRequired")
  .max(GYM_NAME_MAX, "gymNameMax");

export const machineIncrementSchema = z
  .number({ error: "gymStepRange" })
  .min(MACHINE_STEP_LIMITS.min, "gymStepRange")
  .max(MACHINE_STEP_LIMITS.max, "gymStepRange")
  .transform((v) => Math.round(v * 100) / 100);

export const createGymSchema = z.object({
  name: gymNameSchema,
  machineIncrement: machineIncrementSchema,
  makeActive: z.boolean(),
});

export const updateGymSchema = z
  .object({
    id: z.guid(),
    name: gymNameSchema.optional(),
    machineIncrement: machineIncrementSchema.optional(),
  })
  .refine((v) => v.name !== undefined || v.machineIncrement !== undefined, "nothingToUpdate");

export type CreateGymInput = z.input<typeof createGymSchema>;
export type UpdateGymInput = z.input<typeof updateGymSchema>;
