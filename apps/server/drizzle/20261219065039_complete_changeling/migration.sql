CREATE TABLE `security_reports` (
	`project_id` text PRIMARY KEY,
	`key` text NOT NULL,
	`report` text NOT NULL,
	`fetched_at` text NOT NULL
);
