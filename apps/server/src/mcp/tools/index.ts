import type { AnyServerTool } from "../define";
import { askUser } from "./ask-user";
import {
  browserClick,
  browserEvaluate,
  browserLogs,
  browserNavigate,
  browserOpenDevServer,
  browserPress,
  browserSnapshot,
  browserType,
  browserWait,
} from "./browser";
import { browserDialog } from "./browser-dialog";
import { browserMouse } from "./browser-mouse";
import { browserScreenshot } from "./browser-screenshot";
import { browserSelect } from "./browser-select";
import { browserUpload } from "./browser-upload";
import { cleanUpWorktrees } from "./clean-up-worktrees";
import { contextTools } from "./context";
import { contextImportTools } from "./context-import";
import { factoryTools } from "./factory";
import { finish } from "./finish";
import { generateImage } from "./generate-image";
import { githubTools } from "./github";
import { groundTruthTools } from "./ground-truth";
import { jiraTools } from "./jira";
import { orchestratorTools } from "./orchestrator";
import { pmTools } from "./pm";
import { reportProgress } from "./report-progress";
import { requirementsTools } from "./requirements";
import { securityTools } from "./security";
import { shareToChat } from "./share-to-chat";
import { submitSpecTool } from "./submit-spec";
import { suggestFollowups } from "./suggest-followups";
import { wakeupTools } from "./wakeups";

/** Every CodeFactory tool, in the order agents see them. Add new tools here (one file each). */
export const allTools: AnyServerTool[] = [
  reportProgress,
  askUser,
  submitSpecTool,
  shareToChat,
  suggestFollowups,
  finish,
  browserNavigate,
  browserSnapshot,
  browserClick,
  browserType,
  browserPress,
  browserMouse,
  browserSelect,
  browserUpload,
  browserDialog,
  browserScreenshot,
  browserLogs,
  browserWait,
  browserEvaluate,
  browserOpenDevServer,
  generateImage,
  cleanUpWorktrees,
  ...orchestratorTools,
  ...pmTools,
  ...wakeupTools,
  ...githubTools,
  ...jiraTools,
  ...securityTools,
  ...factoryTools,
  ...contextTools,
  ...contextImportTools,
  ...groundTruthTools,
  ...requirementsTools,
];
