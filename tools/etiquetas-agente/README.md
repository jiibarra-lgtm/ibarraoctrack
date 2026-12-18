# Agente de impresión de etiquetas ML (Windows 7+)

Programa que imprime solo las etiquetas de Mercado Libre en la PC del depósito. Lo baja el admin desde
Mercado Libre → Ajustes → "Impresora sin Chrome" (`/api/ml/etiquetas/agente/descarga` le pega al final la
dirección de la app y un token de impresora nuevo).

## Compilar

Go 1.21 es el último que corre en Windows 7, pero 1.21.13 usa `ProcessPrng` (Windows 8+). Se compila con una
copia de Go 1.21.13 donde `ProcessPrng` se cambia por `SystemFunction036` (RtlGenRandom, advapi32):

- `src/runtime/os_windows.go`: cargar `advapi32.dll` / `SystemFunction036` en vez de `bcryptprimitives.dll` / `ProcessPrng`
- `src/internal/syscall/windows/zsyscall_windows.go`: `procProcessPrng = modadvapi32.NewProc("SystemFunction036")`

```
GOROOT=<go-1.21.13-parcheado> GOOS=windows GOARCH=386 go build -a -trimpath -ldflags "-s -w -H windowsgui" -o dist/etiquetas-ml.exe .
```

Trae sus propios certificados (`cacert.pem`, de certifi) porque Windows 7 puede no tener los raíz actuales.
