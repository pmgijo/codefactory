CREATE TABLE `jira_sync_state` (
	`project_id` text PRIMARY KEY,
	`synced_at` text,
	`last_error` text,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `jira_tasks` (
	`project_id` text NOT NULL,
	`key` text NOT NULL,
	`task` text NOT NULL,
	`updated_at` text,
	CONSTRAINT `jira_tasks_pk` PRIMARY KEY(`project_id`, `key`)
);
--> statement-breakpoint
ALTER TABLE `projects` ADD `jira` text;