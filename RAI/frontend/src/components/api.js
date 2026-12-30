const API_BASE = '/api';

// žeton živi samo v pomnilniku strani; osvežitev strani uporabnika odjavi
let auth_token              = null;
let on_unauthorized_handler = null;

// Vrne žeton prijavljenega uporabnika ali null.
export function getAuthToken()
{
	return auth_token;
}

// Pozabi žeton ob odjavi.
export function clearAuthToken()
{
	auth_token = null;
}

// Nastavi funkcijo, ki se pokliče, ko strežnik zavrne žeton.
export function setUnauthorizedHandler(handler)
{
	on_unauthorized_handler = handler;
}

// Kot fetch, le da doda žeton in zazna poteklo prijavo.
export async function authFetch(url, options = {})
{
	const headers = { ...(options.headers || {}) };
	if (auth_token) { headers.Authorization = `Bearer ${auth_token}`; }

	const response = await fetch(url, { ...options, headers });
	if (response.status === 401 && auth_token) { on_unauthorized_handler?.(); }
	return response;
}

async function apiRequest(path, options = {}) {
	const response = await authFetch(`${API_BASE}${path}`, {
		...options,
		headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
	});

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
        throw new Error(data.error || 'Prišlo je do napake.');
    }

    return data;
}

export async function login(identifier, geslo) {
    const data = await apiRequest('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, geslo }),
    });
	auth_token = data.token;
    return data.user;
}

export async function register(userData) {
    return apiRequest('/auth/register', {
        method: 'POST',
        body: JSON.stringify(userData),
    });
}

export async function getUserWorkouts(userId) {
    return apiRequest(`/workouts/user/${userId}`);
}

export async function updateUserProfile(userId, data) {
    return apiRequest(`/users/profile/${userId}`, {
        method: 'PUT',
        body: JSON.stringify(data),
    });
}

export async function leaveGroup(skupinaId, uporabnikId) {
    return apiRequest(`/users/skupina/${skupinaId}/zapusti`, {
        method: 'DELETE',
        body: JSON.stringify({ uporabnikId }),
    });
}

export async function joinGroup(uporabnikId, koda) {
    return apiRequest('/users/skupina/pridruzi-se', {
        method: 'POST',
        body: JSON.stringify({ uporabnikId, koda }),
    });
}

export async function createGroup(uporabnikId, imeSkupine) {
    return apiRequest('/users/skupina/ustvari', {
        method: 'POST',
        body: JSON.stringify({ uporabnikId, imeSkupine }),
    });
}

export async function deleteGroup(skupinaId, uporabnikId) {
    return apiRequest(`/users/skupina/${skupinaId}/izbrisi`, {
        method: 'DELETE',
        body: JSON.stringify({ uporabnikId }),
    });
}

export async function getUserDashboard(userId) {
    return apiRequest(`/users/dashboard/${userId}`);
}

export async function uploadProfilePicture(userId, file) {
    const formData = new FormData();
    formData.append('profilePicture', file);

    const response = await authFetch(`/api/users/profile/${userId}/avatar`, {
        method: 'POST',
        body: formData,
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
        throw new Error(data.error || 'Napaka pri nalaganju profilne slike.');
    }

    return data;
}