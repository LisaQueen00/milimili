import { socket } from '../../lib/realtime/socket'
import {
    useEffect,
    useState,
    type ReactNode,
} from 'react'
import {
    getCurrentUser,
    logout,
    type AuthUser,
} from '../../lib/api/auth'
import { ApiError } from '../../lib/api/client'
import { LoginPage } from './LoginPage'
import { Button } from '../../components/ui'
import { readTheme } from '../../styles/themes'
import { ServerConfig } from './ServerConfig'

import {
    getAuthMode,
    getSessionToken,
    restoreSessionToken,
    clearSessionToken,
} from '../../lib/auth/session'

type AuthState =
    | { status: 'loading' }
    | { status: 'anonymous' }
    | { status: 'authenticated'; user: AuthUser }
    | { status: 'error' }

interface AuthGateProps {
    children: (
        user: AuthUser,
        onLogout: () => Promise<void>,
    ) => ReactNode
}

export function AuthGate({ children }: AuthGateProps) {
    const [state, setState] = useState<AuthState>({
        status: 'loading',
    })
    const [revision, setRevision] = useState(0)

    useEffect(() => {
        let cancelled = false

        async function initialize() {
            try {
                await restoreSessionToken()

                if (cancelled) return

                if (
                    getAuthMode() === 'bearer' &&
                    !getSessionToken()
                ) {
                    setState({ status: 'anonymous' })
                    return
                }

                const user = await getCurrentUser()

                if (!cancelled) {
                    setState({
                        status: 'authenticated',
                        user,
                    })
                }
            } catch (err: unknown) {
                if (cancelled) return

                if (err instanceof ApiError && err.status === 401) {
                    try {
                        await clearSessionToken()

                        if (!cancelled) {
                            setState({ status: 'anonymous' })
                        }
                    } catch {
                        if (!cancelled) {
                            setState({ status: 'error' })
                        }
                    }
                } else {
                    setState({ status: 'error' })
                }
            }
        }

        void initialize()

        return () => {
            cancelled = true
        }
    }, [revision])

    const authenticated = state.status === 'authenticated'

    useEffect(() => {
        if (!authenticated) return

        let cancelled = false

        async function onSessionRevoked() {
            socket.disconnect()

            try {
                await clearSessionToken()

                if (!cancelled) {
                    setState({ status: 'anonymous' })
                }
            } catch {
                if (!cancelled) {
                    setState({ status: 'error' })
                }
            }
        }

        async function verifySession() {
            try {
                await getCurrentUser()
            } catch (err: unknown) {
                if (cancelled) return

                if (err instanceof ApiError && err.status === 401) {
                    onSessionRevoked()
                }
            }
        }

        function onVisibilityChange() {
            if (document.visibilityState === 'visible') {
                void verifySession()
            }
        }

        socket.on('session:revoked', onSessionRevoked)
        socket.on('connect_error', verifySession)
        socket.on('disconnect', verifySession)

        window.addEventListener('focus', verifySession)
        document.addEventListener(
            'visibilitychange',
            onVisibilityChange,
        )

        return () => {
            cancelled = true

            socket.off('session:revoked', onSessionRevoked)
            socket.off('connect_error', verifySession)
            socket.off('disconnect', verifySession)

            window.removeEventListener('focus', verifySession)
            document.removeEventListener(
                'visibilitychange',
                onVisibilityChange,
            )
        }
    }, [authenticated])

    async function handleLogout() {
        await logout()
        setState({ status: 'anonymous' })
    }

    if (state.status === 'authenticated') {
        return <>{children(state.user, handleLogout)}</>
    }
    return (
        <div data-theme={readTheme()}>
            {state.status === 'anonymous' ? (
                <LoginPage
                    onSuccess={(user) =>
                        setState({ status: 'authenticated', user })
                    }
                />
            ) : (
                <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background text-on-surface">
                    {state.status === 'loading' ? (
                        <p>正在连接 milimili…</p>
                    ) : (
                        <>
                            <p>暂时无法连接服务器</p>
                            <div className="w-full max-w-sm px-5">
                                <ServerConfig />
                            </div>
                            <Button
                                onClick={() => {
                                    setState({ status: 'loading' })
                                    setRevision((value) => value + 1)
                                }}
                            >
                                重试
                            </Button>
                        </>
                    )}
                </div>
            )}
        </div>
    )
}