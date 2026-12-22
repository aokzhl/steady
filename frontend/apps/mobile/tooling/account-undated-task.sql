SELECT count(*) = 1
FROM tasks JOIN task_occurrences ON task_occurrences.task_id = tasks.id
WHERE tasks.owner_id = :'owner' AND tasks.title = 'Разобрать фотографии'
    AND task_occurrences.scheduled_on IS NULL;
