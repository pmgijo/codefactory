CREATE TABLE `context_doc_stats` (
	`project_id` text NOT NULL,
	`slug` text NOT NULL,
	`times_injected` integer DEFAULT 0 NOT NULL,
	`times_pulled` integer DEFAULT 0 NOT NULL,
	`last_injected_at` text,
	`last_pulled_at` text,
	CONSTRAINT `context_doc_stats_pk` PRIMARY KEY(`project_id`, `slug`)
);
