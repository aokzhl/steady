SELECT count(*) = 1
FROM tasks JOIN projects ON projects.id = tasks.project_id
WHERE tasks.owner_id = :'owner' AND projects.owner_id = :'owner' AND tasks.title = 'Собрать выводы'
  AND projects.name = 'Студия дизайна' AND projects.color = 'violet' AND projects.archived;
