SELECT count(*) = 1
FROM tasks
JOIN task_occurrences ON task_occurrences.task_id = tasks.id
JOIN time_tool_results ON time_tool_results.task_id = tasks.id
WHERE tasks.owner_id = :'owner' AND time_tool_results.owner_id = :'owner'
  AND tasks.title = 'Гостевое письмо';
