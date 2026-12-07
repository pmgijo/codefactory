import { chunkedSecret } from "../chunked-secret";

/** The keychain entry that holds the Atlassian sign-in (client and tokens), as JSON. */
export const JIRA_SECRET = "jira.oauth" as const;

const secret = chunkedSecret(JIRA_SECRET, "Jira");

/** Reassemble the Jira credential, including the legacy single-entry format. */
export const readJiraSecret = secret.read;
/** Store (or, with null, remove) the Jira credential. */
export const writeJiraSecret = secret.write;
