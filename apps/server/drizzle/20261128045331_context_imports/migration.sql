CREATE TABLE `context_imports` (
	`id` text PRIMARY KEY,
	`project_id` text NOT NULL,
	`host` text NOT NULL,
	`state` text NOT NULL,
	`import` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `context_imports_project` ON `context_imports` (`project_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `context_imports_state` ON `context_imports` (`state`);