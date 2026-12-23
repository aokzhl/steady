SELECT count(*) = 1 AND bool_and(labels.name = 'макеты' AND labels.deleted_at IS NULL)
  AND (SELECT count(*) = 1 FROM labels
    WHERE owner_id = :'owner' AND name = 'важное' AND deleted_at IS NOT NULL)
FROM task_labels
JOIN tasks ON tasks.id = task_labels.task_id
JOIN labels ON labels.id = task_labels.label_id
WHERE task_labels.owner_id = :'owner' AND tasks.owner_id = :'owner'
  AND labels.owner_id = :'owner' AND tasks.title = 'Собрать выводы';
