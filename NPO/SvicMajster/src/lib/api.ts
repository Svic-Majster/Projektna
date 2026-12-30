import { File } from 'expo-file-system';
import { env } from '../config/env';
import type { LoginResponse } from '../types/auth';

let auth_token: string | null                   = null;
let on_unauthorized_handler: (() => void) | null = null;

// Nastavi žeton, ki se pošilja z vsemi zahtevki; null ga odstrani.
export function setAuthToken(token: string | null)
{
	auth_token = token;
}

// Nastavi funkcijo, ki se pokliče, ko strežnik zavrne žeton.
export function setUnauthorizedHandler(handler: (() => void) | null)
{
	on_unauthorized_handler = handler;
}

// Vrne glavo z žetonom ali prazen objekt, če uporabnik ni prijavljen.
function authHeaders(): Record<string, string>
{
	if (!auth_token) { return {}; }
	return { Authorization: `Bearer ${auth_token}` };
}

// Odjavi uporabnika, če je strežnik zavrnil njegov žeton.
function checkUnauthorized(status: number)
{
	if (status === 401 && auth_token) { on_unauthorized_handler?.(); }
}

// Pripravi sliko za FormData; Expo fetch podpira samo dele z bytes(), ne pa { uri }.
function imagePart(uri: string, name: string)
{
	return { name, type: 'image/jpeg', bytes: () => new File(uri).bytes() } as any;
}

type RequestOptions = RequestInit & {
  path: string;
};

export async function apiRequest<T>({ path, headers, ...options }: RequestOptions): Promise<T> {
  const url = `${env.apiBaseUrl}${path}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
		...authHeaders(),
        ...(headers || {}),
      },
      signal: controller.signal,
    });

    clearTimeout(timeout);

	checkUnauthorized(response.status);

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data?.error || 'Napaka pri komunikaciji s strežnikom.');
    }

    return data as T;
  } catch (error) {
    clearTimeout(timeout);
    console.log('API ERROR:', error);
    throw error;
  }
}

export async function updateUserProfile(userId: number, data: { ime: string; priimek: string; username: string }) {
    return apiRequest<{ id: number; ime: string; priimek: string; username: string; email: string; skupni_xp: number }>({
        path: `/users/profile/${userId}`,
        method: 'PUT',
        body: JSON.stringify(data),
    });
}

export async function uploadProfilePicture(
    userId: number,
    imageUri: string
) {
    const formData = new FormData();

    formData.append('profilePicture', imagePart(imageUri, 'profile.jpg'));

    const response = await fetch(
        `${env.apiBaseUrl}/users/profile/${userId}/avatar`,
        {
            method: 'POST',
			headers: authHeaders(),
            body: formData,
        }
    );
	checkUnauthorized(response.status);

    const data = await response.json();

    if (!response.ok) {
        throw new Error(data?.error || 'Napaka pri nalaganju slike.');
    }

    return data;
}

// prijava z obrazom: poslje identifier + eno sliko
export async function faceLogin(identifier: string, imageUri: string) {
    const formData = new FormData();
    formData.append('identifier', identifier);
    formData.append('image', imagePart(imageUri, 'login.jpg'));

    const response = await fetch(`${env.apiBaseUrl}/auth/face-login`, {
        method: 'POST',
        body: formData,
    });

    const data = await response.json();

    if (!response.ok) {
        throw new Error(data?.error || 'Prijava z obrazom ni uspela.');
    }

    return data as LoginResponse;
}

// registracija obraza: poslje uporabnikId + vec slik
export async function faceEnroll(userId: number, imageUris: string[]) {
    const formData = new FormData();
    formData.append('uporabnikId', String(userId));

    imageUris.forEach((uri, i) => { formData.append('images', imagePart(uri, `enroll_${i}.jpg`)); });

    const response = await fetch(`${env.apiBaseUrl}/auth/face-enroll`, {
        method: 'POST',
		headers: authHeaders(),
        body: formData,
    });
	checkUnauthorized(response.status);

    const data = await response.json();

    if (!response.ok) {
        throw new Error(data?.error || 'Registracija obraza ni uspela.');
    }

    return data as { message: string; uporabljenih_slik: number; preskocenih_slik: number };
}

export async function getUserProfile(userId: number) {
    return apiRequest<any>({
        path: `/users/profile/${userId}`,
        method: 'GET',
    });
}

export async function getUserGroups(userId: number) {
    return apiRequest<any[]>({
        path: `/users/uporabnik/${userId}/skupine`,
        method: 'GET',
    });
}

export async function getGroupLeaderboard(groupId: number) {
    return apiRequest<any>({
        path: `/skupina/${groupId}/leaderboard`,
        method: 'GET',
    });
}

export async function joinGroup(userId: number, koda: string) {
    return apiRequest<any>({
        path: `/users/skupina/pridruzi-se`,
        method: 'POST',
        body: JSON.stringify({ uporabnikId: userId, koda }),
    });
}

export async function createGroup(userId: number, imeSkupine: string) {
    return apiRequest<any>({
        path: `/users/skupina/ustvari`,
        method: 'POST',
        body: JSON.stringify({ uporabnikId: userId, imeSkupine }),
    });
}

export async function leaveGroup(groupId: number, userId: number) {
    return apiRequest<any>({
        path: `/users/skupina/${groupId}/zapusti`,
        method: 'DELETE',
        body: JSON.stringify({ uporabnikId: userId }),
    });
}

export async function deleteGroup(groupId: number, userId: number) {
    return apiRequest<any>({
        path: `/users/skupina/${groupId}/izbrisi`,
        method: 'DELETE',
        body: JSON.stringify({ uporabnikId: userId }),
    });
}