import { z } from "zod";
import { platform } from "../../public/platforms.js";

const idPattern = /^[a-z0-9-]{2,50}$/;

export const currentReadingQuerySchema = z.object({
  loc: z.enum(["israel", "diaspora"]).optional().default("diaspora"),
});

export const linksListQuerySchema = z.object({
  parasha_id: z.string().trim().regex(idPattern, "invalid parasha_id"),
  target_kind: z.enum(["parasha", "haftarah"]).optional(),
});

// NEW: schema for tanach links listing
export const tanachLinksQuerySchema = z.object({
  book_id: z.string().trim().regex(idPattern, "invalid book_id"),
  chapter: z.preprocess(
    (v) => (typeof v === "string" ? parseInt(v, 10) : v),
    z.number().int().min(1).max(300)
  ),
});

export const searchSongsQuerySchema = z.object({
  q: z.string().trim().min(2, "query too short").max(100, "query too long"),
});

const musicUrl = z.string().trim().url().max(2048).refine(url=>!!platform(url));
const credit=z.string().trim().max(160).optional().nullable();
const title=z.string().trim().min(1).max(200).transform(s=>s.replace(/[<>]/g, "").trim()).pipe(z.string().min(1));
const songSchema = z.object({
  title,
  title_alt: title.nullish(),
  singer: credit,
  singer_alt: credit,
  composer: credit,
  composer_alt: credit,
  version: z.string().trim().max(60).optional().nullable(),
  external_url: musicUrl.optional().nullable(),
  urls: z.array(musicUrl).max(8).optional()
});

const multiSubmission = z.object({
  song: songSchema,
  parasha_id: z.never().optional(),
  existing_link_id: z.number().int().positive().optional(),
  references: z.array(z.object({
    parasha_id: z.string().trim().regex(idPattern).optional(),
    book_id: z.string().trim().regex(idPattern).optional(),
    target_kind: z.enum(["parasha","haftarah","tanach"]),
    verse_ref: z.string().trim().max(240).nullable().optional()
  })).max(40).default([]),
  added_by: z.string().trim().max(80).optional().nullable()
}).refine(body=>!body.existing_link_id || body.references.length || body.song.urls?.length);

export const songEditSchema=z.object({
  revision:z.string().length(64),
  pending:z.boolean(),
  song:songSchema.extend({urls:z.array(musicUrl).max(64)}),
  references:z.array(z.object({
    id:z.number().int().positive().optional(),
    position:z.number().int().nonnegative().optional(),
    parasha_id:z.string().trim().regex(idPattern).optional(),
    book_id:z.string().trim().regex(idPattern).optional(),
    target_kind:z.enum(["parasha","haftarah","tanach","tehilim"]),
    verse_ref:z.string().trim().max(500).nullable()
  })).max(120)
});

const singleSubmission = z
  .object({
    parasha_id: z.string().trim().regex(idPattern, "invalid parasha_id"),
    target_kind: z.enum(["parasha", "haftarah", "tanach"]),
    target_id: z.string().trim().regex(idPattern).nullable().optional(),

    // NEW: fields for tanach links
    book_id: z.string().trim().regex(idPattern).optional(),
    chapter: z
      .preprocess(
        (v) => (v === null || v === undefined ? undefined : typeof v === "string" ? parseInt(v, 10) : v),
        z.number().int().min(1).max(300).optional()
      ),

    references: z.never().optional(),
    song: songSchema,
    verse_ref: z.string().trim().max(60).optional().nullable(),
    added_by: z.string().trim().max(80).optional().nullable(),
  })
  .superRefine((val, ctx) => {
    // haftarah requires target_id
    if (val.target_kind === "haftarah" && !val.target_id) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["target_id"], message: "target_id required for haftarah" });
    }
    // tanach requires book_id + chapter
    if (val.target_kind === "tanach") {
      if (!val.book_id) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["book_id"], message: "book_id required for tanach" });
      }
      if (!val.chapter) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["chapter"], message: "chapter required for tanach" });
      }
    }
  });

export const linkCreateSchema = z.union([multiSubmission, singleSubmission]);
