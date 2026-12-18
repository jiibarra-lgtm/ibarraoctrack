// Agente de impresión de etiquetas de Mercado Libre (OC Track) para Windows 7 en adelante.
//
// Doble clic al .exe que baja la app: se instala en %LOCALAPPDATA%\EtiquetasML, se agrega al inicio de Windows
// y queda imprimiendo solo en la impresora predeterminada. Trae su propia conexión segura (TLS 1.2) y
// certificados, así que no depende de PowerShell ni de .NET (Windows 7 viene sin TLS 1.2).
//
// La dirección de la app y el token de la impresora van pegados al final del .exe (los agrega la app al bajarlo):
//   ...exe...  "\n#ETIQUETASML#" + JSON {"base": "...", "token": "..."}
//
// Se compila con Go 1.21 (el último que corre en Windows 7):
//   GOOS=windows GOARCH=386 go build -trimpath -ldflags "-s -w -H windowsgui" -o etiquetas-ml.exe
package main

import (
	"bytes"
	"crypto/tls"
	"crypto/x509"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

//go:embed cacert.pem
var caPEM []byte

const marker = "\n#ETIQUETASML#"
const agentName = "EtiquetasML-agente.exe"

var sumatraURLs = []string{
	"https://www.sumatrapdfreader.org/dl/rel/3.5.2/SumatraPDF-3.5.2.exe",
	"https://www.sumatrapdfreader.org/dl/rel/3.4.6/SumatraPDF-3.4.6.exe",
}

type config struct {
	Base  string `json:"base"`
	Token string `json:"token"`
}

var (
	user32   = syscall.NewLazyDLL("user32.dll")
	kernel32 = syscall.NewLazyDLL("kernel32.dll")
	msgBox   = user32.NewProc("MessageBoxW")
	mutexFn  = kernel32.NewProc("CreateMutexW")
)

func alert(title, text string, icon uintptr) {
	t, _ := syscall.UTF16PtrFromString(title)
	m, _ := syscall.UTF16PtrFromString(text)
	msgBox.Call(0, uintptr(unsafe.Pointer(m)), uintptr(unsafe.Pointer(t)), icon)
}

func dir() string {
	base := os.Getenv("LOCALAPPDATA")
	if base == "" {
		base = filepath.Join(os.Getenv("USERPROFILE"), "Local Settings", "Application Data")
	}
	return filepath.Join(base, "EtiquetasML")
}

func logf(format string, a ...any) {
	p := filepath.Join(dir(), "registro.txt")
	if st, err := os.Stat(p); err == nil && st.Size() > 1<<20 {
		b, _ := os.ReadFile(p)
		os.WriteFile(p, b[len(b)-200_000:], 0o644)
	}
	f, err := os.OpenFile(p, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return
	}
	defer f.Close()
	fmt.Fprintf(f, "%s  %s\r\n", time.Now().Format("2006-01-02 15:04:05"), fmt.Sprintf(format, a...))
}

func readConfig() (config, error) {
	var c config
	self, err := os.Executable()
	if err != nil {
		return c, err
	}
	b, err := os.ReadFile(self)
	if err != nil {
		return c, err
	}
	i := bytes.LastIndex(b, []byte(marker))
	if i < 0 {
		return c, errors.New("este programa no tiene los datos de conexión: bajalo de nuevo desde la app")
	}
	if err := json.Unmarshal(bytes.TrimSpace(b[i+len(marker):]), &c); err != nil || c.Base == "" || len(c.Token) < 32 {
		return c, errors.New("datos de conexión inválidos: bajalo de nuevo desde la app")
	}
	return c, nil
}

func client(timeout time.Duration) *http.Client {
	pool := x509.NewCertPool()
	pool.AppendCertsFromPEM(caPEM)
	return &http.Client{Timeout: timeout, Transport: &http.Transport{
		Proxy:           http.ProxyFromEnvironment,
		TLSClientConfig: &tls.Config{RootCAs: pool, MinVersion: tls.VersionTLS12},
	}}
}

func hidden(cmd *exec.Cmd) *exec.Cmd {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000} // CREATE_NO_WINDOW
	return cmd
}

func defaultPrinter() string {
	out, err := hidden(exec.Command("wmic", "printer", "where", "default=true", "get", "name")).Output()
	if err != nil {
		return ""
	}
	lines := strings.Split(strings.ReplaceAll(string(out), "\r", ""), "\n")
	for _, l := range lines[1:] {
		if l = strings.TrimSpace(l); l != "" {
			return l
		}
	}
	return ""
}

func download(url, dst string) error {
	r, err := client(5 * time.Minute).Get(url)
	if err != nil {
		return err
	}
	defer r.Body.Close()
	if r.StatusCode != 200 {
		return fmt.Errorf("HTTP %d", r.StatusCode)
	}
	tmp := dst + ".tmp"
	f, err := os.Create(tmp)
	if err != nil {
		return err
	}
	n, err := io.Copy(f, r.Body)
	f.Close()
	if err != nil || n < 1_000_000 {
		os.Remove(tmp)
		if err == nil {
			err = errors.New("archivo incompleto")
		}
		return err
	}
	return os.Rename(tmp, dst)
}

// ---------- instalación (doble clic) ----------

func install() {
	if _, err := readConfig(); err != nil {
		alert("Etiquetas ML", err.Error(), 0x10)
		return
	}
	d := dir()
	if err := os.MkdirAll(d, 0o755); err != nil {
		alert("Etiquetas ML", "No se pudo crear la carpeta: "+err.Error(), 0x10)
		return
	}
	// si ya había uno andando, se para para reemplazarlo
	hidden(exec.Command("taskkill", "/F", "/IM", agentName)).Run()
	time.Sleep(800 * time.Millisecond)

	self, _ := os.Executable()
	agent := filepath.Join(d, agentName)
	b, err := os.ReadFile(self)
	if err == nil {
		err = os.WriteFile(agent, b, 0o755)
	}
	if err != nil {
		alert("Etiquetas ML", "No se pudo copiar el programa: "+err.Error(), 0x10)
		return
	}

	sum := filepath.Join(d, "SumatraPDF.exe")
	if _, err := os.Stat(sum); err != nil {
		var last error
		for _, u := range sumatraURLs {
			if last = download(u, sum); last == nil {
				break
			}
		}
		if last != nil {
			alert("Etiquetas ML", "No se pudo bajar SumatraPDF (el programa que imprime los PDF): "+last.Error()+"\n\nRevisá la conexión a internet y abrilo de nuevo.", 0x10)
			return
		}
	}

	// arranque automático con Windows (sólo este usuario, no pide permisos de administrador)
	hidden(exec.Command("reg", "add", `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, "/v", "EtiquetasML", "/t", "REG_SZ", "/d", `"`+agent+`" -agente`, "/f")).Run()

	if err := exec.Command(agent, "-agente").Start(); err != nil {
		alert("Etiquetas ML", "No se pudo arrancar: "+err.Error(), 0x10)
		return
	}
	logf("Instalado")
	pr := defaultPrinter()
	msg := "Listo. La impresión automática de etiquetas ya está andando y arranca sola cada vez que prendas la PC.\n\n"
	if pr != "" {
		msg += "Imprime en: " + pr + " (la impresora predeterminada de Windows).\n\n"
	} else {
		msg += "OJO: no encontré impresora predeterminada. Elegí una en Panel de control > Dispositivos e impresoras.\n\n"
	}
	msg += "Registro de lo que imprime: " + filepath.Join(d, "registro.txt") + "\n\nSi usabas la pestaña de etiquetas en Chrome, cerrala (si no, salen dos veces)."
	alert("Etiquetas ML", msg, 0x40)
}

// ---------- agente ----------

func agentLoop() {
	name, _ := syscall.UTF16PtrFromString("Local\\EtiquetasML")
	h, _, e := mutexFn.Call(0, 0, uintptr(unsafe.Pointer(name)))
	if h == 0 || e == syscall.ERROR_ALREADY_EXISTS {
		return // ya hay uno andando
	}
	c, err := readConfig()
	if err != nil {
		logf("Error: %v", err)
		return
	}
	d := dir()
	os.MkdirAll(d, 0o755)
	sum := filepath.Join(d, "SumatraPDF.exe")
	pc, _ := os.Hostname()
	logf("Agente iniciado en %s", pc)
	hc := client(3 * time.Minute)
	for {
		wait := tick(hc, c, sum, pc)
		time.Sleep(wait)
	}
}

func tick(hc *http.Client, c config, sum, pc string) (wait time.Duration) {
	wait = 60 * time.Second
	defer func() {
		if r := recover(); r != nil {
			logf("Error inesperado: %v", r)
			wait = 2 * time.Minute
		}
	}()
	req, _ := http.NewRequest("GET", c.Base+"/api/ml/etiquetas/agente?pc="+pc, nil)
	req.Header.Set("Authorization", "Bearer "+c.Token)
	r, err := hc.Do(req)
	if err != nil {
		logf("Sin conexión: %v", err)
		return 2 * time.Minute
	}
	defer r.Body.Close()
	if n, err := strconv.Atoi(r.Header.Get("X-Next")); err == nil && n > 0 {
		wait = time.Duration(n) * time.Second
	}
	switch {
	case r.StatusCode == 401:
		logf("El token no va más: bajá el programa de nuevo desde la app")
		return 30 * time.Minute
	case r.StatusCode == 204:
		return wait
	case r.StatusCode != 200:
		b, _ := io.ReadAll(io.LimitReader(r.Body, 300))
		logf("La app respondió %d: %s", r.StatusCode, strings.TrimSpace(string(b)))
		return 2 * time.Minute
	}
	ids := r.Header.Get("X-Shipments")
	f := filepath.Join(filepath.Dir(sum), "hoja.pdf")
	pdf, err := io.ReadAll(r.Body)
	if err != nil || len(pdf) < 500 {
		logf("PDF incompleto: %v", err)
		return 2 * time.Minute
	}
	if err := os.WriteFile(f, pdf, 0o644); err != nil {
		logf("No se pudo guardar el PDF: %v", err)
		return 2 * time.Minute
	}
	if err := hidden(exec.Command(sum, "-print-to-default", "-silent", "-print-settings", "noscale", f)).Run(); err != nil {
		logf("No se pudo imprimir (%v). Revisá que haya una impresora predeterminada.", err)
		return 2 * time.Minute
	}
	body, _ := json.Marshal(map[string]string{"ids": ids})
	pr, _ := http.NewRequest("POST", c.Base+"/api/ml/etiquetas/agente", bytes.NewReader(body))
	pr.Header.Set("Authorization", "Bearer "+c.Token)
	pr.Header.Set("Content-Type", "application/json")
	if res, err := hc.Do(pr); err == nil {
		res.Body.Close()
		logf("Impresas: %s", ids)
	} else {
		logf("Impresas %s, pero no se pudo avisar a la app: %v", ids, err)
	}
	return 20 * time.Second
}

func main() {
	for _, a := range os.Args[1:] {
		if a == "-agente" {
			agentLoop()
			return
		}
	}
	install()
}
