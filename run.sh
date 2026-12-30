#!/usr/bin/env bash
#
# Zažene celoten projekt: Docker servise, testne podatke in Expo s QR kodo.
#
#   ./run.sh          zagon (testni podatki se dodajo samo prvič)
#   ./run.sh --seed   zagon in ponastavitev testnih uporabnikov
#   ./run.sh --stop   ustavi Docker servise (podatki ostanejo)
#
# LAN_IP=1.2.3.4 ./run.sh   ročno določen naslov računalnika
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$ROOT_DIR/NPO/SvicMajster"
COMPOSE_FILE="$ROOT_DIR/RAI/docker-compose.yml"
RAI_ENV="$ROOT_DIR/RAI/.env"
BACKEND_ENV="$ROOT_DIR/RAI/backend/.env"
APP_ENV="$APP_DIR/.env"
MOSQUITTO_DIR="$ROOT_DIR/RAI/mosquitto/config"
HEALTH_URL="http://localhost:3000/api/health"
EXPO_PORT=8081

docker_cmd=(docker)
force_seed=false
env_changed=false

# Izpiše korak.
step()
{
	printf '\n\033[1;34m==> %s\033[0m\n' "$1"
}

# Izpiše opozorilo, zagon se nadaljuje.
warn()
{
	printf '\033[1;33mOpozorilo: %s\033[0m\n' "$1" >&2
}

# Izpiše napako in konča skripto.
fail()
{
	printf '\033[1;31mNapaka: %s\033[0m\n' "$1" >&2
	exit 1
}

# Zažene docker compose za ta projekt.
compose()
{
	"${docker_cmd[@]}" compose -f "$COMPOSE_FILE" "$@"
}

# Vrne vrednost ključa iz .env datoteke ali prazen niz.
getEnv()
{
	local file="$1"
	local key="$2"
	awk -v key="$key" '
		index($0, key "=") == 1 { value = substr($0, length(key) + 2) }
		END {
			sub(/\r$/, "", value)
			if (value ~ /^".*"$/ || value ~ /^\047.*\047$/) { value = substr(value, 2, length(value) - 2) }
			print value
		}
	' "$file"
}

# Nastavi ključ v .env datoteki; ostale vrstice in dovoljenja pusti pri miru.
setEnv()
{
	local file="$1"
	local key="$2"
	local value="$3"
	local content

	if [[ "$(getEnv "$file" "$key")" == "$value" ]]; then return; fi

	content="$(KEY="$key" VALUE="$value" awk '
		index($0, ENVIRON["KEY"] "=") == 1 { if (!done) { print ENVIRON["KEY"] "=" ENVIRON["VALUE"] } done = 1; next }
		{ print }
		END { if (!done) { print ENVIRON["KEY"] "=" ENVIRON["VALUE"] } }
	' "$file")"
	printf '%s\n' "$content" > "$file"
	env_changed=true
}

# Ustvari .env datoteko iz primera, berljivo samo lastniku.
createEnv()
{
	install -m 600 "$1.example" "$1"
	echo "Ustvarjena datoteka ${1#"$ROOT_DIR"/}"
}

# Preveri, da so nameščeni vsi potrebni programi.
checkTools()
{
	local tool
	for tool in docker node npm npx curl openssl ip ss awk; do
		command -v "$tool" > /dev/null || fail "Manjka program: $tool"
	done
	docker compose version > /dev/null 2>&1 || fail "Manjka vtičnik docker compose"
}

# Zažene Docker, če ne teče, in po potrebi uporabi sudo.
startDocker()
{
	if docker info > /dev/null 2>&1; then return; fi

	if ! systemctl is-active --quiet docker; then
		echo "Docker ne teče, zaganjam ga (potrebno je geslo za sudo)."
		sudo systemctl start docker || fail "Dockerja ni mogoče zagnati"
	fi
	if docker info > /dev/null 2>&1; then return; fi

	docker_cmd=(sudo docker)
	"${docker_cmd[@]}" info > /dev/null || fail "Docker ni dosegljiv"
}

# Vrne naslov računalnika v lokalnem omrežju; VPN povezave preskoči.
findLanIp()
{
	local device
	device="$(ip -4 route show default | awk '{ for (i = 1; i < NF; i++) { if ($i == "dev" && $(i + 1) !~ /^(wg|tun|tap|ppp|proton|tailscale|docker|br-|veth)/) { print $(i + 1); exit } } }')"
	if [[ -z "$device" ]]; then return; fi
	ip -4 -o addr show dev "$device" scope global | awk '{ split($4, parts, "/"); print parts[1]; exit }'
}

# Pripravi .env datoteke za strežnik; obstoječih gesel ne spreminja.
prepareServerEnv()
{
	local new_password
	local key

	if [[ ! -f "$BACKEND_ENV" ]]; then
		createEnv "$BACKEND_ENV"
		new_password="$(openssl rand -hex 16)"
		if [[ -f "$RAI_ENV" ]]; then new_password="$(getEnv "$RAI_ENV" DB_PASSWORD)"; fi
		setEnv "$BACKEND_ENV" DB_PASSWORD "$new_password"
		setEnv "$BACKEND_ENV" MQTT_PASSWORD "$(openssl rand -hex 16)"
		# novo geslo mora dobiti tudi broker
		rm -f "$MOSQUITTO_DIR/passwordfile"
	fi
	if [[ ! -f "$RAI_ENV" ]]; then
		createEnv "$RAI_ENV"
		for key in DB_USER DB_PASSWORD DB_DATABASE; do setEnv "$RAI_ENV" "$key" "$(getEnv "$BACKEND_ENV" "$key")"; done
	fi
	if [[ -z "$(getEnv "$BACKEND_ENV" JWT_SECRET)" ]]; then setEnv "$BACKEND_ENV" JWT_SECRET "$(openssl rand -hex 32)"; fi
}

# Ustvari datoteko z geslom za MQTT broker, če manjka.
prepareMqttPassword()
{
	if [[ -f "$MOSQUITTO_DIR/passwordfile" ]]; then return; fi

	"${docker_cmd[@]}" run --rm -v "$MOSQUITTO_DIR:/mosquitto/config" eclipse-mosquitto:2 \
		mosquitto_passwd -b -c /mosquitto/config/passwordfile "$(getEnv "$BACKEND_ENV" MQTT_USER)" "$(getEnv "$BACKEND_ENV" MQTT_PASSWORD)" || fail "Gesla za MQTT ni bilo mogoče ustvariti"
}

# Mobilni aplikaciji nastavi trenutni naslov računalnika in prijavo za MQTT.
prepareAppEnv()
{
	local lan_ip="$1"

	if [[ ! -f "$APP_ENV" ]]; then createEnv "$APP_ENV"; fi
	env_changed=false
	setEnv "$APP_ENV" EXPO_PUBLIC_API_BASE_URL "http://$lan_ip:3000/api"
	setEnv "$APP_ENV" EXPO_PUBLIC_MQTT_HOST "$lan_ip"
	setEnv "$APP_ENV" EXPO_PUBLIC_MQTT_PORT 9001
	setEnv "$APP_ENV" EXPO_PUBLIC_MQTT_USER "$(getEnv "$BACKEND_ENV" MQTT_USER)"
	setEnv "$APP_ENV" EXPO_PUBLIC_MQTT_PASSWORD "$(getEnv "$BACKEND_ENV" MQTT_PASSWORD)"
}

# Namesti pakete mobilne aplikacije.
installAppPackages()
{
	cd "$APP_DIR"
	# pri kopiranju projekta se povezave v .bin pokvarijo, zato je potrebna čista namestitev
	if [[ -L node_modules/.bin/expo ]]; then npm install --no-audit --no-fund --loglevel=error
	else npm ci --no-audit --no-fund --loglevel=error
	fi
}

# Počaka, da backend odgovori in se poveže z MQTT brokerjem.
waitForBackend()
{
	local attempt
	for attempt in {1..60}; do
		if curl -fs -m 3 "$HEALTH_URL" > /dev/null; then break; fi
		if (( attempt == 60 )); then
			compose logs --tail 40 backend db
			fail "Backend ne odgovarja na $HEALTH_URL"
		fi
		sleep 1
	done

	for attempt in {1..10}; do
		if [[ "$(compose logs --no-color backend 2>&1)" == *"MQTT topici prijavljeni"* ]]; then return; fi
		sleep 1
	done
	warn "Backend ni povezan z MQTT, zato treningi ne bodo delovali. Preveri MQTT_USER in MQTT_PASSWORD v RAI/backend/.env ali izbriši RAI/mosquitto/config/passwordfile in znova zaženi skripto."
}

# Doda testne podatke, če jih še ni ali če je zahtevana ponastavitev.
seedDatabase()
{
	local existing
	# shellcheck disable=SC2016
	existing="$(compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "SELECT COUNT(*) FROM uporabniki WHERE username = '"'svic_mojster'"'"' < /dev/null)"

	if [[ "$force_seed" == false && "$existing" != "0" ]]; then
		echo "Testni podatki že obstajajo (ponastavitev: ./run.sh --seed)."
		return
	fi
	compose exec -T backend node db/seed.js < /dev/null
}

# Če je vklopljen ufw, lokalnemu omrežju dovoli dostop do Expo.
openFirewall()
{
	local lan_ip="$1"
	local subnet

	if ! command -v ufw > /dev/null || ! systemctl is-active --quiet ufw; then return; fi

	subnet="$(ip -4 route show scope link src "$lan_ip" | awk '$1 ~ /\// { print $1; exit }')"
	if [[ -z "$subnet" ]]; then
		warn "Omrežja za požarni zid ni mogoče določiti; po potrebi sam dovoli vrata $EXPO_PORT."
		return
	fi
	sudo ufw allow from "$subnet" to any port "$EXPO_PORT" proto tcp comment 'SvicMajster Expo' || warn "Pravila za požarni zid ni bilo mogoče dodati."
}

# Zažene Expo v ospredju, da je vidna QR koda.
startExpo()
{
	local lan_ip="$1"
	local expo_args=(--port "$EXPO_PORT")

	# spremenjene EXPO_PUBLIC_ vrednosti zahtevajo prazen predpomnilnik
	if [[ "$env_changed" == true ]]; then expo_args+=(--clear); fi

	cat <<-EOF

		Splet:     http://localhost:3000
		Telefon:   http://$lan_ip:3000
		Prijava:   svic_mojster / testni123
		Ustavitev: Ctrl+C za Expo, nato ./run.sh --stop

		Skeniraj QR kodo z aplikacijo Expo Go (telefon mora biti v istem omrežju).

	EOF
	cd "$APP_DIR"
	REACT_NATIVE_PACKAGER_HOSTNAME="$lan_ip" exec npx expo start "${expo_args[@]}"
}

# Izvede vse korake po vrsti.
main()
{
	local lan_ip
	local mode="${1:-}"

	if (( EUID == 0 )); then fail "Skripte ne zaganjaj s sudo; za geslo bo vprašala sama."; fi

	case "$mode" in
		"") ;;
		--seed) force_seed=true ;;
		--stop) ;;
		*) fail "Neznana možnost: $mode (na voljo: --seed, --stop)" ;;
	esac

	checkTools
	step "Docker"
	startDocker
	if [[ "$mode" == --stop ]]; then
		compose down
		return
	fi

	lan_ip="${LAN_IP:-$(findLanIp)}"
	if [[ -z "$lan_ip" ]]; then fail "Naslova v lokalnem omrežju ni mogoče najti. Zaženi: LAN_IP=<naslov> ./run.sh"; fi
	if [[ -n "$(ss -ltnH "sport = :$EXPO_PORT")" ]]; then fail "Vrata $EXPO_PORT so zasedena. Verjetno Expo že teče v drugem oknu; najprej ga ustavi s Ctrl+C."; fi

	step "Nastavitve (naslov: $lan_ip)"
	prepareServerEnv
	prepareMqttPassword
	prepareAppEnv "$lan_ip"

	step "Paketi mobilne aplikacije"
	installAppPackages

	step "Strežnik (prvič lahko traja nekaj minut)"
	compose up --build -d
	waitForBackend

	step "Testni podatki"
	seedDatabase

	step "Požarni zid"
	openFirewall "$lan_ip"

	step "Expo"
	startExpo "$lan_ip"
}

main "$@"
