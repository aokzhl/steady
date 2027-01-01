-- The account is of the Google the flow has chosen, not the one of EMAIL.
SELECT count(*) = 1 FROM tasks WHERE owner_id <> :'owner' AND title = 'Гостевое письмо';
