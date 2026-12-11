CREATE TABLE `security_fixes` (
	`session_id` text PRIMARY KEY,
	`project_id` text NOT NULL,
	`findings` text NOT NULL,
	`started_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `security_reports` (
	`project_id` text PRIMARY KEY,
	`key` text NOT NULL,
	`report` text NOT NULL,
	`fetched_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `security_fixes_project` ON `security_fixes` (`project_id`,`started_at`);