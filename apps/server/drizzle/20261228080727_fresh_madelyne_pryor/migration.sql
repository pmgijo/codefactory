CREATE TABLE `studio_answers` (
	`project_id` text NOT NULL,
	`key` text NOT NULL,
	`job` text NOT NULL,
	`answer` text NOT NULL,
	`used_on` text NOT NULL,
	CONSTRAINT `studio_answers_pk` PRIMARY KEY(`project_id`, `key`)
);
