/**
 * context-agent's text generation: the app answers one model call in the shape of the operation's
 * JSON Schema (`POST /api/text-generation`), with no tools, memory or conversation.
 *
 * @module provider-context-agent/server/textGeneration
 */
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import { TextGenerationError } from "@t3tools/contracts/git";
import { imageMimeTypeFromBytes } from "@t3tools/shared/image";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import type * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import type { ProviderTextGeneration } from "@t3tools/provider-core/server/textGeneration";
import * as TextGenerationOperations from "@t3tools/provider-core/server/textGenerationOperations";
import { toJsonSchemaObject } from "@t3tools/provider-core/server/textGenerationUtils";

import { engineSelectionFor } from "./adapter.ts";
import type { ContextAgentEngineUnavailableError } from "./engine.ts";
import { normalizeEngineUrl } from "./engineHttp.ts";
import type { ContextAgentEngineCatalog } from "./status.ts";

// The app gives up after two minutes; waiting a little longer hears it say so.
const GENERATION_TIMEOUT = "150 seconds";
// The app takes at most four images of up to 5 MiB each.
const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const isTextGenerationError = Schema.is(TextGenerationError);
const decodeRefusal = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      error: Schema.String,
      issues: Schema.optional(Schema.Array(Schema.String)),
    }),
  ),
);

const REFUSALS: Readonly<Record<string, (issues: ReadonlyArray<string>) => string>> = {
  model_selection_required: () =>
    "Select a model in the context-agent engine, or choose one for this text.",
  login_required: () =>
    "The context-agent engine is not signed in to this model's provider. Sign in from the provider's settings.",
  provider_unavailable: () =>
    "The context-agent engine cannot use this model's provider right now.",
  model_unavailable: () =>
    "The context-agent engine does not list this model with that effort. Choose another model.",
  model_list_failed: () => "The context-agent engine could not read the provider's models.",
  text_generation_failed: () => "The model failed to answer in the context-agent engine.",
  text_generation_timeout: () => "The model did not answer in time.",
  output_schema_mismatch: (issues) =>
    `The model's answer did not have the requested shape: ${issues.slice(0, 3).join("; ")}`,
};

function refusalDetail(status: number, answer: string): string {
  const refusal = decodeRefusal(answer);
  // An app older than `/api/text-generation` answers its unknown route with an empty 404.
  if (Option.isNone(refusal) && status === 404) {
    return "This context-agent engine cannot generate text. Update the app to use it here.";
  }
  return refusal.pipe(
    Option.flatMap(({ error, issues = [] }) =>
      Option.map(Record.get(REFUSALS, error), (detail) => detail(issues)),
    ),
    Option.getOrElse(() => "The context-agent engine refused the text generation request."),
  );
}

export interface ContextAgentTextGenerationInput {
  /** The app's URL: the running app's, or one this server starts. */
  readonly engineUrl: Effect.Effect<string, ContextAgentEngineUnavailableError>;
  readonly httpClient: HttpClient.HttpClient;
  /** The engine's catalog, as the status probe last saw it, keyed by T3 slug. */
  readonly engineCatalog: () => Effect.Effect<ContextAgentEngineCatalog>;
  readonly resolveAttachmentPath: (attachment: ChatAttachment) => string | null;
  readonly fileSystem: FileSystem.FileSystem;
}

export function makeContextAgentTextGeneration(
  input: ContextAgentTextGenerationInput,
): ProviderTextGeneration {
  // An image the app would refuse, or that cannot be read, is left out; the prompt names it.
  const readImages = (attachments: ReadonlyArray<ChatAttachment> | undefined) =>
    Effect.forEach(
      (attachments ?? [])
        .filter((attachment) => attachment.type === "image")
        .filter((attachment) => attachment.sizeBytes <= MAX_IMAGE_BYTES)
        .slice(0, MAX_IMAGES),
      (attachment) => {
        const path = input.resolveAttachmentPath(attachment);
        if (path === null) return Effect.succeed([]);
        return input.fileSystem.readFile(path).pipe(
          Effect.map((bytes) => {
            const mimeType = imageMimeTypeFromBytes(bytes);
            return mimeType === null || bytes.byteLength > MAX_IMAGE_BYTES
              ? []
              : [{ mimeType, data: Buffer.from(bytes).toString("base64") }];
          }),
          Effect.orElseSucceed(() => []),
        );
      },
    ).pipe(Effect.map((images) => images.flat()));

  const run: TextGenerationOperations.Runner = Effect.fn("ContextAgentTextGeneration.run")(
    function* (request) {
      // A slug the engine does not list leaves the choice to the app's own selection.
      const model = yield* engineSelectionFor(input, request.modelSelection);
      const images = yield* readImages(request.attachments);
      const engineUrl = yield* input.engineUrl.pipe(
        Effect.mapError(
          (cause) =>
            new TextGenerationError({ operation: request.operation, detail: cause.message, cause }),
        ),
      );
      const response = yield* input.httpClient.execute(
        HttpClientRequest.post(`${normalizeEngineUrl(engineUrl)}/api/text-generation`).pipe(
          HttpClientRequest.bodyJsonUnsafe({
            prompt: request.prompt,
            schema: toJsonSchemaObject(request.outputSchema),
            ...(model === null ? {} : { model }),
            ...(images.length === 0 ? {} : { images }),
          }),
        ),
      );
      const answer = yield* response.text;
      if (response.status !== 200) {
        return yield* new TextGenerationError({
          operation: request.operation,
          detail: refusalDetail(response.status, answer),
        });
      }
      return yield* TextGenerationOperations.decodeJsonReply(request, "context-agent", answer);
    },
    (effect, request) =>
      effect.pipe(
        Effect.scoped,
        Effect.timeoutOrElse({
          duration: GENERATION_TIMEOUT,
          orElse: () =>
            Effect.fail(
              new TextGenerationError({
                operation: request.operation,
                detail: "The context-agent engine did not answer in time.",
              }),
            ),
        }),
        Effect.mapError((cause) =>
          isTextGenerationError(cause)
            ? cause
            : new TextGenerationError({
                operation: request.operation,
                detail: "The context-agent engine is not reachable. Try again.",
                cause,
              }),
        ),
      ),
  );

  return TextGenerationOperations.fromRunner(
    "ContextAgentTextGeneration",
    TextGenerationOperations.withoutInvestigation("context-agent", run),
  );
}
