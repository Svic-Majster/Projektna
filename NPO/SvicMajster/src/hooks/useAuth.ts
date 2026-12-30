import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getUserProfile, setAuthToken, setUnauthorizedHandler } from '../lib/api';
import { authService } from '../services/auth.service';
import type {
    AuthResult,
    LoginPayload,
	LoginResponse,
    RegisterPayload,
    User,
} from '../types/auth';

const STORAGE_KEY = '@svicmajster_user';
const TOKENS_KEY  = '@svicmajster_tokens';

type UseAuthReturn = {
    user: User | null;
	mqttToken: string | null;
    loading: boolean;
    login: (payload: LoginPayload) => Promise<AuthResult>;
	startSession: (session: LoginResponse) => Promise<void>;
    register: (payload: RegisterPayload) => Promise<AuthResult>;
    logout: () => Promise<void>;
    updateUser: (updated: User) => Promise<void>;
};

export function useAuth(): UseAuthReturn {
    const [user, setUser] = useState<User | null>(null);
	const [mqtt_token, setMqttToken] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
		setUnauthorizedHandler(() => { logout(); });
        restoreUser();
		return () => { setUnauthorizedHandler(null); };
    }, []);

    const restoreUser = async () => {
        try {
            const storedUser = await AsyncStorage.getItem(STORAGE_KEY);

			const stored_tokens = await AsyncStorage.getItem(TOKENS_KEY);

			// seja iz starejše različice nima žetonov, zato je potrebna nova prijava
			if (storedUser && stored_tokens)
			{
				const saved_user = JSON.parse(storedUser);
				const tokens     = JSON.parse(stored_tokens);

				setAuthToken(tokens.token);
				setMqttToken(tokens.mqtt_token);
				setUser(saved_user);

				// neveljaven žeton uporabnika odjavi, brez povezave pa ostane prijavljen
				getUserProfile(saved_user.id).catch(() => {});
			}
        } catch (error) {
            console.error('Napaka pri branju uporabnika iz shrambe:', error);
        } finally {
            setLoading(false);
        }
    };

	// Shrani uporabnika in žetona po uspešni prijavi.
	const startSession = async (session: LoginResponse) =>
	{
		setAuthToken(session.token);
		setMqttToken(session.mqtt_token);
		setUser(session.user);
		await AsyncStorage.setItem(TOKENS_KEY, JSON.stringify({ token: session.token, mqtt_token: session.mqtt_token }));
		await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(session.user));
	};

    const login = async (payload: LoginPayload): Promise<AuthResult> => {
        try {
            const data = await authService.login(payload);

			await startSession(data);

            return {
                success: true,
                message: data.message,
            };
        } catch (error) {
            return {
                success: false,
                message:
                    error instanceof Error ? error.message : 'Prijava ni uspela.',
            };
        }
    };

    const register = async (payload: RegisterPayload): Promise<AuthResult> => {
        try {
            const data = await authService.register(payload);

            return {
                success: true,
                message: data.message,
            };
        } catch (error) {
            return {
                success: false,
                message:
                    error instanceof Error ? error.message : 'Registracija ni uspela.',
            };
        }
    };

    const logout = async () => {
		setAuthToken(null);
		setMqttToken(null);
        setUser(null);
        await AsyncStorage.removeItem(STORAGE_KEY);
		await AsyncStorage.removeItem(TOKENS_KEY);
    };

    const updateUser = async (updated: User) => {
        setUser(updated);
        await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    };

    return {
        user,
		mqttToken: mqtt_token,
        loading,
        login,
		startSession,
        register,
        logout,
        updateUser,
    };
}
