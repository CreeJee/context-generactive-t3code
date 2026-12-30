/**
 * What the user reads for each refusal the context-agent engine answers its account, sign-in and
 * settings requests with. The app's own words for a cause stay in the app.
 *
 * @module provider-context-agent/server/engineRefusals
 */
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";

const ENGINE_REFUSALS: Readonly<Record<string, string>> = {
  invalid_callback_url: "This is not the address the browser ended on after this sign-in.",
  callback_state_mismatch:
    "This address belongs to another sign-in. Copy the address of the latest one.",
  login_not_pending: "This sign-in is no longer waiting. Start again.",
  login_already_completed: "This sign-in has already finished.",
  login_in_progress: "Another account is being added in the context-agent engine. Finish it first.",
  login_required: "The sign-in has ended. Sign in to this account again.",
  login_denied: "The provider declined the sign-in.",
  account_login_failed: "The context-agent engine could not finish the sign-in. Start again.",
  account_store_unavailable: "The context-agent engine could not read its accounts. Try again.",
  account_list_unavailable: "The context-agent engine could not read its accounts. Try again.",
  invalid_account_label: "Enter a name for the account.",
  invalid_account_id: "The context-agent engine has no such account.",
  oauth_account_not_found: "The context-agent engine no longer has this account.",
  oauth_account_missing_credential:
    "This account's sign-in is missing from the keychain. Add the account again.",
  oauth_account_removing: "This account is being removed.",
  oauth_account_in_use: "This account is in use. Use another account first.",
  oauth_account_conflicting_credential:
    "The keychain holds another sign-in for this account. Add the account again.",
  oauth_account_copy_unverified:
    "The context-agent engine could not confirm this account's sign-in. Add the account again.",
  invalid_settings: "Check the endpoint's base URL.",
  account_not_found: "The context-agent engine no longer has this endpoint.",
  keychain_failed: "The context-agent engine could not use this computer's keychain.",
  settings_partially_saved:
    "The context-agent engine saved only part of the endpoint. Check it and save it again.",
  settings_unavailable: "The context-agent engine could not read or save its settings. Try again.",
  endpoint_unavailable: "The endpoint did not answer.",
  provider_unavailable: "The context-agent engine cannot use this provider right now.",
  model_unavailable: "The context-agent engine does not list this model with that effort.",
  model_list_failed: "The context-agent engine could not read the provider's models.",
  invalid_board_settings:
    "The context-agent engine did not take this value. It runs 1 to 32 Goal tasks at once, and a branch name uses only letters, digits and . _ / -.",
  role_model_unavailable:
    "The context-agent engine cannot run this model. Check that its provider is signed in and that the model and effort are right.",
  project_not_found: "The context-agent engine no longer has this project.",
  wiki_proposal_not_pending: "These proposed wiki entries are no longer waiting for approval.",
  vocabulary_entry_not_found: "The vocabulary no longer has this entry.",
  vocabulary_name_taken:
    "The vocabulary already has an entry with this Korean name or English name.",
  vocabulary_entry_changed:
    "This entry was changed elsewhere since you opened it. Your list has been refreshed.",
  vocabulary_full: "The vocabulary is full. Remove an entry first.",
  settings_failed: "The context-agent engine could not save the setting. Try again in a moment.",
  storage_failed: "The context-agent engine could not save the setting. Try again in a moment.",
  goal_merge_settings_storage_failed:
    "The context-agent engine could not save the setting. Try again in a moment.",
  board_storage_failed:
    "The context-agent engine could not save the setting. Try again in a moment.",
  kagi_key_required: "Register a Kagi API key first.",
};

const decodeRefusal = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ error: Schema.String })),
);

/** The code the app's refusal body names, when it names one. */
export const engineRefusalCode = (body: string): Option.Option<string> =>
  Option.map(decodeRefusal(body), ({ error }) => error);

/** The user's words for the app's refusal body, naming a code it has no words for. */
export const engineRefusalMessage = (body: string): string =>
  Option.match(engineRefusalCode(body), {
    onNone: () => "The context-agent engine refused this request.",
    onSome: (error) =>
      Option.getOrElse(
        Record.get(ENGINE_REFUSALS, error),
        () => `The context-agent engine refused this request (${error}).`,
      ),
  });
