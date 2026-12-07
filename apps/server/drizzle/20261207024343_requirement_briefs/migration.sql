CREATE TABLE `requirement_briefs` (
	`id` text PRIMARY KEY,
	`project_id` text NOT NULL,
	`session_id` text,
	`brief` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `requirement_briefs_project` ON `requirement_briefs` (`project_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `requirement_briefs_session` ON `requirement_briefs` (`session_id`);