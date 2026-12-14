import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  type AssertBidirectionalContract,
  type AssertExactKeys,
  cinemaFilmSchema,
  cinemaOverviewSchema,
  cinemaScreeningItemSchema,
  homeLightTableAssetSchema,
  homePayloadSchema,
} from './schemas';
import type {
  CinemaFilmDTO,
  CinemaOverviewDTO,
  CinemaScreeningItemDTO,
  HomeLightTableAssetDTO,
  HomePayloadDTO,
} from './types';

// Strict compile-time test helpers:
// - ExpectTrue<T> accepts ONLY literal `true` (rejects `false`, `boolean`, and `never`).
// - ExpectNever<T> accepts ONLY `never` (rejects `true`, `false`, and any non-never type).
type ExpectTrue<T> = [T] extends [true] ? ([true] extends [T] ? true : never) : never;
type ExpectNever<T> = [T] extends [never] ? true : never;
type ExpectFalse<T> = [T] extends [false] ? ([false] extends [T] ? true : never) : never;

interface SampleContractDTO {
  id: string;
  title: string;
  note: string | null;
  tags: string[];
  meta?: { label: string };
}

const sampleContractSchema = z.object({
  id: z.string(),
  title: z.string(),
  note: z.string().nullable(),
  tags: z.array(z.string()),
  meta: z.object({ label: z.string() }).optional(),
});

// 1. Exact matching contract (with shared optional & nullable fields) -> true
const _okExactMatch: ExpectTrue<AssertBidirectionalContract<typeof sampleContractSchema, SampleContractDTO>> = true;
const _okExactKeys: ExpectTrue<AssertExactKeys<SampleContractDTO, z.output<typeof sampleContractSchema>>> = true;

// 2. DTO-only extra optional field -> rejected (never)
interface DtoExtraOptional extends SampleContractDTO {
  dtoOnlyOptional?: string;
}
const _rejectDtoExtraOptionalKeys: ExpectFalse<
  AssertExactKeys<DtoExtraOptional, z.output<typeof sampleContractSchema>>
> = true;
const _rejectDtoExtraOptional: ExpectNever<
  AssertBidirectionalContract<typeof sampleContractSchema, DtoExtraOptional>
> = true;

// 3. Schema-only extra optional field -> rejected (never)
const _schemaExtraOptional = sampleContractSchema.extend({
  schemaOnlyOptional: z.string().optional(),
});
const _rejectSchemaExtraOptionalKeys: ExpectFalse<
  AssertExactKeys<SampleContractDTO, z.output<typeof _schemaExtraOptional>>
> = true;
const _rejectSchemaExtraOptional: ExpectNever<
  AssertBidirectionalContract<typeof _schemaExtraOptional, SampleContractDTO>
> = true;

// 4. One-sided extra required field (DTO-only and Schema-only) -> rejected (never)
interface DtoExtraRequired extends SampleContractDTO {
  dtoOnlyRequired: number;
}
const _schemaExtraRequired = sampleContractSchema.extend({
  schemaOnlyRequired: z.number(),
});
const _rejectDtoExtraRequired: ExpectNever<
  AssertBidirectionalContract<typeof sampleContractSchema, DtoExtraRequired>
> = true;
const _rejectSchemaExtraRequired: ExpectNever<
  AssertBidirectionalContract<typeof _schemaExtraRequired, SampleContractDTO>
> = true;

// 5. One-sided deleted field (DTO missing field and Schema missing field) -> rejected (never)
type DtoMissingTitle = Omit<SampleContractDTO, 'title'>;
const _schemaMissingTitle = sampleContractSchema.omit({ title: true });
const _rejectDtoMissingField: ExpectNever<
  AssertBidirectionalContract<typeof sampleContractSchema, DtoMissingTitle>
> = true;
const _rejectSchemaMissingField: ExpectNever<
  AssertBidirectionalContract<typeof _schemaMissingTitle, SampleContractDTO>
> = true;

// 6. Field type narrowing & widening -> both rejected (never)
const _schemaNarrowTitle = sampleContractSchema.extend({
  title: z.literal(''),
});
const _schemaWidenTitle = sampleContractSchema.extend({
  title: z.union([z.string(), z.number()]),
});
const _rejectNarrowing: ExpectNever<AssertBidirectionalContract<typeof _schemaNarrowTitle, SampleContractDTO>> = true;
const _rejectWidening: ExpectNever<AssertBidirectionalContract<typeof _schemaWidenTitle, SampleContractDTO>> = true;

// 7. Optionality & nullability mismatches -> rejected (never)
const _schemaRequiredMeta = sampleContractSchema.extend({
  meta: z.object({ label: z.string() }),
});
const _schemaOptionalTitle = sampleContractSchema.extend({
  title: z.string().optional(),
});
const _schemaNonNullNote = sampleContractSchema.extend({
  note: z.string(),
});
const _schemaNullableTitle = sampleContractSchema.extend({
  title: z.string().nullable(),
});
const _rejectOptionalToRequired: ExpectNever<
  AssertBidirectionalContract<typeof _schemaRequiredMeta, SampleContractDTO>
> = true;
const _rejectRequiredToOptional: ExpectNever<
  AssertBidirectionalContract<typeof _schemaOptionalTitle, SampleContractDTO>
> = true;
const _rejectDropNullable: ExpectNever<
  AssertBidirectionalContract<typeof _schemaNonNullNote, SampleContractDTO>
> = true;
const _rejectAddNullable: ExpectNever<
  AssertBidirectionalContract<typeof _schemaNullableTitle, SampleContractDTO>
> = true;

// 8. Both sides sharing identical optional fields -> accepted (true)
interface SharedOptionalDTO extends SampleContractDTO {
  sharedOptional?: string;
}
const _schemaSharedOptional = sampleContractSchema.extend({
  sharedOptional: z.string().optional(),
});
const _okSharedOptional: ExpectTrue<
  AssertBidirectionalContract<typeof _schemaSharedOptional, SharedOptionalDTO>
> = true;

// 9. Verify all 5 production Home & Cinema contracts satisfy AssertBidirectionalContract
const _okHomeLightTable: ExpectTrue<
  AssertBidirectionalContract<typeof homeLightTableAssetSchema, HomeLightTableAssetDTO>
> = true;
const _okHomePayload: ExpectTrue<AssertBidirectionalContract<typeof homePayloadSchema, HomePayloadDTO>> = true;
const _okCinemaScreening: ExpectTrue<
  AssertBidirectionalContract<typeof cinemaScreeningItemSchema, CinemaScreeningItemDTO>
> = true;
const _okCinemaOverview: ExpectTrue<
  AssertBidirectionalContract<typeof cinemaOverviewSchema, CinemaOverviewDTO>
> = true;
const _okCinemaFilm: ExpectTrue<AssertBidirectionalContract<typeof cinemaFilmSchema, CinemaFilmDTO>> = true;

describe('Phase 08.6-R3 — Bidirectional & Exact-Key Compile-Time Contract Matrix', () => {
  it('enforces exact top-level keys, bidirectional assignability, optionality, and nullability across positive and negative cases', () => {
    const assertions = [
      _okExactMatch,
      _okExactKeys,
      _rejectDtoExtraOptionalKeys,
      _rejectDtoExtraOptional,
      _rejectSchemaExtraOptionalKeys,
      _rejectSchemaExtraOptional,
      _rejectDtoExtraRequired,
      _rejectSchemaExtraRequired,
      _rejectDtoMissingField,
      _rejectSchemaMissingField,
      _rejectNarrowing,
      _rejectWidening,
      _rejectOptionalToRequired,
      _rejectRequiredToOptional,
      _rejectDropNullable,
      _rejectAddNullable,
      _okSharedOptional,
      _okHomeLightTable,
      _okHomePayload,
      _okCinemaScreening,
      _okCinemaOverview,
      _okCinemaFilm,
    ];
    expect(assertions.every((v) => v === true)).toBe(true);
  });
});
