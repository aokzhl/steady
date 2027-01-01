import logging


class WithoutQueries(logging.Filter):
    """
    Keeps queries out of the access log of uvicorn: the one of the callback has the code and the
    `state` of a sign-in, and no other request of sso has any.
    """

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.args, tuple) and len(record.args) == 5:
            client, method, path, *rest = record.args
            record.args = (client, method, str(path).partition("?")[0], *rest)
        return True


_without_queries = WithoutQueries()


def keep_queries_out() -> None:
    logging.getLogger("uvicorn.access").addFilter(_without_queries)
