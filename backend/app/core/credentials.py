from fastapi import HTTPException, Request, status


def extract_bearer_token(
    authorization: str | None,
) -> str | None:
    if authorization is None:
        return None

    scheme, _, token = authorization.partition(" ")

    if (
        scheme.lower() != "bearer"
        or not token
        or any(char.isspace() for char in token)
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authorization header",
        )

    return token


def get_session_token(request: Request) -> str | None:
    authorization = request.headers.get("authorization")

    if authorization is not None:
        return extract_bearer_token(authorization)

    return request.cookies.get("milimili_session")