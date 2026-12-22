SELECT count(*) = 1
FROM tasks JOIN task_occurrences ON task_occurrences.task_id = tasks.id
WHERE tasks.owner_id = :'owner' AND tasks.title = 'Купить билеты в театр' AND tasks.priority = 'high'
  AND tasks.note = '**Партер**'
  AND task_occurrences.scheduled_on > current_date AND task_occurrences.planned_time = 1080;
