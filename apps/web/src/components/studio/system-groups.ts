/**
 * The kind of system the old app calls, from its name and calls, so a long list can be settled a
 * group at a time. Plain word rules over what was already read; nothing is read again.
 */

export const SYSTEM_KINDS = [
  "Authentication",
  "Web services",
  "Database",
  "Messaging and queues",
  "Files and documents",
  "Email and notifications",
  "Other",
] as const;
export type SystemKind = (typeof SYSTEM_KINDS)[number];

const RULES: [SystemKind, RegExp][] = [
  [
    "Authentication",
    /\b(auth\w*|login|logon|sso|oauth|saml|ldap|identity|token|jwt|kerberos|active directory|adfs|okta|credential\w*|session)\b/i,
  ],
  [
    "Messaging and queues",
    /\b(queue|mq|ibm ?mq|kafka|topic|jms|rabbit\w*|sqs|sns|service ?bus|event ?hub|message ?broker|pub\/?sub)\b/i,
  ],
  [
    "Database",
    /\b(sql|db|database|oracle|mongo\w*|postgres\w*|mysql|db2|jdbc|odbc|stored ?proc\w*|table|query|repository|dao)\b/i,
  ],
  [
    "Files and documents",
    /\b(file|ftp|sftp|s3|blob|bucket|share ?point|document\w*|upload|download|pdf|storage|csv|report ?server)\b/i,
  ],
  [
    "Email and notifications",
    /\b(e-?mail|smtp|sms|notification\w*|notify|push|twilio|sendgrid)\b/i,
  ],
  [
    "Web services",
    /\b(https?|get|post|put|patch|delete|api|rest|soap|wsdl|web ?service\w*|endpoint|url|asmx|svc|graphql|service)\b/i,
  ],
];

export function kindOf(name: string, calls: string[]): SystemKind {
  const text = `${name} ${calls.slice(0, 20).join(" ")}`;
  for (const [kind, rule] of RULES) if (rule.test(text)) return kind;
  return "Other";
}
