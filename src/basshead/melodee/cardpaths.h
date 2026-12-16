// Sampled Head — dónde está la tarjeta, la carpeta Melodee y la carpeta del plugin.
//
// Melodee no carga el plugin desde la tarjeta: lo copia a /run/melodee-plugins/stage/<n>/ (la tarjeta está montada
// sin permiso para ejecutar) y deja ahí enlaces a las carpetas que hay junto al .clap (p. ej. Sonidos). Por eso la ruta
// que recibe el plugin NO sirve para saber dónde está la tarjeta. Se busca, por orden:
//   1. la ruta del .clap, si está en <tarjeta>/Melodee/Plugins/ (otros hosts, pruebas);
//   2. el destino de un enlace junto al .clap (apunta a la carpeta real del plugin en la tarjeta);
//   3. el primer punto de montaje bajo /media/ (/proc/mounts), igual que hace Melodee;
//   4. /media/card.
#pragma once
#include <cstdio>
#include <filesystem>
#include <string>
#include <system_error>
#include <vector>

namespace shpaths {
namespace fs = std::filesystem;

struct Places {
    std::string card;      // raíz de la tarjeta
    std::string melodee;   // <tarjeta>/Melodee
    std::string plugin;    // carpeta real del plugin en la tarjeta (o la de la copia si no se encuentra)
    std::string how;       // cómo se encontró (para el registro)
};

inline std::string parentOf(const std::string& p) {
    const size_t s = p.find_last_of('/');
    return s == std::string::npos || s == 0 ? std::string("/") : p.substr(0, s);
}
inline bool isDir(const std::string& p) { std::error_code e; return !p.empty() && fs::is_directory(p, e); }

// Primer montaje bajo /media/ (los espacios llegan como \040)
inline std::string firstMediaMount() {
    FILE* f = std::fopen("/proc/mounts", "r");
    if (!f) return {};
    char dev[512], mnt[512];
    std::string found;
    while (std::fscanf(f, "%511s %511s %*s %*s %*d %*d", dev, mnt) == 2) {
        std::string m;
        for (const char* p = mnt; *p; ++p) {
            if (p[0] == '\\' && p[1] >= '0' && p[1] <= '7' && p[2] && p[3]) { m += (char)((p[1] - '0') * 64 + (p[2] - '0') * 8 + (p[3] - '0')); p += 3; }
            else m += *p;
        }
        if (m.rfind("/media/", 0) == 0 && isDir(m)) { found = m; break; }
    }
    std::fclose(f);
    return found;
}

inline Places find(const std::string& clapPath, const std::string& pluginName) {
    Places r;
    auto fromPluginsPath = [&](const std::string& path, const char* how) {
        const size_t at = path.find("/Plugins/");
        if (at == std::string::npos) return false;
        r.melodee = path.substr(0, at);
        r.card = parentOf(r.melodee);
        const size_t end = path.find('/', at + 9);
        r.plugin = end == std::string::npos ? path : path.substr(0, end);
        r.how = how;
        return isDir(r.melodee);
    };
    if (fromPluginsPath(clapPath, "ruta del plugin")) return r;
    // 2. enlaces junto al .clap
    std::error_code e;
    const std::string here = parentOf(clapPath);
    for (fs::directory_iterator it(here, e), end; !e && it != end; it.increment(e)) {
        std::error_code e2;
        if (!it->is_symlink(e2)) continue;
        const fs::path real = fs::canonical(it->path(), e2);
        if (e2) continue;
        if (fromPluginsPath(real.string(), "enlace junto al plugin")) return r;
    }
    // 3. y 4. la tarjeta montada
    std::string card = firstMediaMount();
    r.how = "montaje /media";
    if (card.empty() && isDir("/media/card")) { card = "/media/card"; r.how = "/media/card"; }
    if (!card.empty()) {
        r.card = card; r.melodee = card + "/Melodee";
        r.plugin = isDir(r.melodee + "/Plugins/" + pluginName) ? r.melodee + "/Plugins/" + pluginName : here;
        return r;
    }
    // sin tarjeta a la vista: lo de antes
    r.melodee = parentOf(here); r.card = parentOf(r.melodee); r.plugin = here; r.how = "sin tarjeta (copia)";
    return r;
}

// Ruta canónica (sigue enlaces); si no existe, la misma
inline std::string real(const std::string& p) {
    std::error_code e;
    const fs::path c = fs::canonical(p, e);
    return e ? p : c.string();
}

} // namespace shpaths
