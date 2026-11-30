CREATE TABLE `pr_gates` (
	`project_id` text NOT NULL,
	`number` integer NOT NULL,
	`record` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT `pr_gates_pk` PRIMARY KEY(`project_id`, `number`)
);
