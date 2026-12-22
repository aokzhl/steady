SELECT count(*) = 1 AND bool_and(tasks.title = 'Купить билеты' AND tasks.deleted_at IS NOT NULL)
FROM tasks JOIN task_occurrences ON task_occurrences.task_id = tasks.id
WHERE tasks.owner_id = :'owner';
