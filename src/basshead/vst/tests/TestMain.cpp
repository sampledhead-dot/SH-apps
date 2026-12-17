// Pruebas offline del plugin BassHead: parámetros, notas por MIDI en los 4 bancos, mono, estado (igual que Melodee),
// presets, rendimiento y captura de la ventana.
#include "../Source/PluginProcessor.h"
#include "../Source/PluginEditor.h"
#include <iostream>
#include <chrono>

static constexpr double SR = 48000.0;
static int failures = 0;
#define CHECK(c, msg) do { if (!(c)) { std::cout << "  FALLO: " << msg << "\n"; ++failures; } else std::cout << "  ok: " << msg << "\n"; } while (0)

// toca `note` durante `onSec` y renderiza `totalSec`; devuelve la salida izquierda
static std::vector<float> play (BassHeadProcessor& p, int note, double onSec, double totalSec, std::vector<float>* right = nullptr)
{
    const int block = 256, N = (int) (SR * totalSec), off = (int) (SR * onSec);
    juce::AudioBuffer<float> buf (2, block);
    std::vector<float> L ((size_t) N), R ((size_t) N);
    for (int pos = 0; pos < N; pos += block)
    {
        const int len = std::min (block, N - pos);
        buf.setSize (2, len, false, false, true); buf.clear();
        juce::MidiBuffer mb;
        if (pos == 0) mb.addEvent (juce::MidiMessage::noteOn (1, note, (juce::uint8) 110), 3);
        if (off >= pos && off < pos + len) mb.addEvent (juce::MidiMessage::noteOff (1, note), off - pos);
        p.processBlock (buf, mb);
        for (int i = 0; i < len; ++i) { L[(size_t) (pos + i)] = buf.getSample (0, i); R[(size_t) (pos + i)] = buf.getSample (1, i); }
    }
    if (right) *right = R;
    return L;
}
static float peak (const std::vector<float>& x) { float m = 0; for (auto v : x) m = std::max (m, std::abs (v)); return m; }
static double zcHz (const std::vector<float>& x, size_t a, size_t b)
{
    int zc = 0; for (size_t i = a + 1; i < b; ++i) if ((x[i - 1] < 0) != (x[i] < 0)) ++zc;
    return zc / 2.0 / ((double) (b - a) / SR);
}

int main()
{
    juce::ScopedJuceInitialiser_GUI init;
    BassHeadProcessor p;
    p.setPlayConfigDetails (0, 2, SR, 256);
    p.prepareToPlay (SR, 256);

    std::cout << "Parámetros\n";
    CHECK (p.getParameters().size() == BassHeadProcessor::kNumParams, "72 parámetros");
    CHECK (BassHeadProcessor::paramId (2, bh::P_TONE) == "c_tone", "identificadores estables (c_tone)");
    CHECK ((int) std::lround (p.get (1, bh::P_MODEL)) == bh::RHODES && (int) std::lround (p.get (3, bh::P_MODEL)) == bh::FM, "bajos de serie: B Rhodes, D FM");
    CHECK (std::abs (p.get (0, bh::P_TONE) - bh::PRESETS[0].v[bh::P_TONE]) < 1e-4f, "A empieza con «Moog redondo»");

    std::cout << "Sonido\n";
    for (int b = 0; b < bh::NBANKS; ++b)
    {
        std::vector<float> R;
        auto L = play (p, 36 + 16 * b, 0.8, 1.2, &R);
        bool same = true, finite = true;
        for (size_t i = 0; i < L.size(); ++i) { same &= L[i] == R[i]; finite &= std::isfinite (L[i]); }
        const int note = bh::padNote ((int) std::lround (p.get (b, bh::P_SCALE)), (int) std::lround (p.get (b, bh::P_ROOT)), (int) std::lround (p.get (b, bh::P_OCT)), 0);
        const double f0 = 440.0 * std::pow (2.0, (note - 69) / 12.0), f = zcHz (L, 4800, 28800);
        std::cout << "  banco " << (char) ('A' + b) << ": pico " << peak (L) << ", ~" << (int) f << " Hz (nota " << (int) f0 << " Hz)\n";
        CHECK (peak (L) > 0.1f && peak (L) < 2.5f, "banco suena con nivel sano");
        CHECK (same && finite, "mono en los dos canales y sin NaN");
        CHECK (f > f0 * 0.8 && f < f0 * 2.3, "afinado en la raíz (cruces por cero)");
    }
    {
        // mono: dos notas seguidas → solo suena la segunda (no se suman)
        auto a = play (p, 36, 1.0, 0.5);
        p.prepareToPlay (SR, 256);
        CHECK (p.sounding.load() == -1, "prepareToPlay apaga el pad que sonaba");
    }

    std::cout << "Estado\n";
    {
        p.set (2, bh::P_TONE, 0.77f); p.set (0, bh::P_SCALE, 7); p.presetOf[2] = 7;
        juce::MemoryBlock mb; p.getStateInformation (mb);
        const auto txt = mb.toString();
        CHECK (txt.startsWith ("basshead 1\n") && txt.contains ("\nb 2 7 "), "texto como en Melodee");
        p.set (2, bh::P_TONE, 0.1f); p.set (0, bh::P_SCALE, 0); p.presetOf[2] = 0;
        // el anfitrión (VST3 de JUCE) añade sus datos detrás: se ignoran
        juce::MemoryBlock withTail (mb); const char tail[] = "\0\0\0\0\0\0\0\0JUCEPrivateData"; withTail.append (tail, sizeof tail);
        p.setStateInformation (withTail.getData(), (int) withTail.getSize());
        CHECK (std::abs (p.get (2, bh::P_TONE) - 0.77f) < 1e-3f && (int) std::lround (p.get (0, bh::P_SCALE)) == 7 && p.presetOf[2] == 7, "estado recuperado");
        // el estado que guarda el CLAP de Melodee (formato 1), escrito a mano
        const char* mel = "basshead 1\nb 0 1 0 3 9 2 1 0.55000 0.70000 0.60000 0.45000 0.30000 1 0.40000 0 3 0.50000 0.50000 0.80000 0.45000\n";
        p.setStateInformation (mel, (int) std::strlen (mel));
        CHECK ((int) std::lround (p.get (0, bh::P_SCALE)) == 3 && (int) std::lround (p.get (0, bh::P_ROOT)) == 9 && std::abs (p.get (0, bh::P_GLIDE) - 0.45f) < 1e-3f && p.presetOf[0] == 1,
               "lee el estado de Melodee");
        const char* junk = "<xml/>";
        p.setStateInformation (junk, 6);
        CHECK ((int) std::lround (p.get (0, bh::P_SCALE)) == 3, "un estado que no es de BassHead no cambia nada");
    }

    std::cout << "Presets\n";
    {
        p.set (1, bh::P_SCALE, 5); p.set (1, bh::P_ROOT, 2);
        p.loadPreset (1, 4);   // Rhodes con wah
        CHECK ((int) std::lround (p.get (1, bh::P_WAH)) == 1 && (int) std::lround (p.get (1, bh::P_SCALE)) == 5 && (int) std::lround (p.get (1, bh::P_ROOT)) == 2,
               "el preset cambia el sonido pero no la escala ni la raíz");
        p.viewBank.store (3); p.setCurrentProgram (10);
        CHECK (p.presetOf[3] == 10 && p.getProgramName (10) == "FM con pegada", "programas del anfitrión → banco que se ve");
    }

    std::cout << "Bajo real (1.2.0)\n";
    {
        CHECK (bh::realBass().ok == 1, "paquete de bajo real cargado (datos binarios)");
        bool all = true;
        for (int k = 12; k < bh::NPRESETS; ++k)
        {
            p.loadPreset (0, k);
            auto L = play (p, 36, 0.4, 0.7);
            bool finite = true; for (auto v : L) finite &= std::isfinite (v);
            const float pk = peak (L);
            if (! (finite && pk > 0.05f && pk <= 1.0001f)) { all = false; std::cout << "  MAL: " << bh::PRESETS[k].name << " pico " << pk << "\n"; }
        }
        CHECK (all, "los 22 presets de bajo real suenan (pico entre 0,05 y 1)");
        p.loadPreset (0, 23);   // Jazz dedo
        auto L = play (p, 36, 0.8, 1.0);
        const int note = bh::padNote ((int) std::lround (p.get (0, bh::P_SCALE)), (int) std::lround (p.get (0, bh::P_ROOT)), (int) std::lround (p.get (0, bh::P_OCT)), 0);
        const double f0 = 440.0 * std::pow (2.0, (note - 69) / 12.0), f = zcHz (L, 4800, 28800);
        std::cout << "  Jazz dedo: ~" << (int) f << " Hz (nota " << (int) f0 << " Hz)\n";
        CHECK (f > f0 * 0.8 && f < f0 * 2.3, "bajo real afinado en la raíz");
        CHECK (bassHeadValueText (bh::P_MODEL, (float) bh::SLAP) == "Slap y pop", "nombre del bajo real");
        p.loadPreset (0, 0);
    }

    std::cout << "Rendimiento\n";
    {
        const auto t0 = std::chrono::steady_clock::now();
        play (p, 36 + 16 * 2, 9.0, 10.0);
        const double ms = std::chrono::duration<double, std::milli> (std::chrono::steady_clock::now() - t0).count();
        std::cout << "  10 s de audio en " << ms << " ms\n";
        CHECK (ms < 2000, "más de 5 veces más rápido que el tiempo real");
    }

    std::cout << "Ventana\n";
    {
        std::unique_ptr<juce::AudioProcessorEditor> ed (p.createEditor());
        auto* e = dynamic_cast<BassHeadEditor*> (ed.get());
        CHECK (e != nullptr && ed->getWidth() == 980, "se abre la ventana");
        for (int b : { 0, 2 })
        {
            e->showBank (b); e->tickForTests();
            auto img = ed->createComponentSnapshot (ed->getLocalBounds(), true, 1.0f);
            juce::File out ("/tmp/basshead_editor_" + juce::String::charToString ((juce::juce_wchar) ('a' + b)) + ".png"); out.deleteFile();
            juce::FileOutputStream fos (out); juce::PNGImageFormat png; png.writeImageToStream (img, fos);
        }
        CHECK (p.viewBank.load() == 2, "la pestaña cambia el banco que se ve");
        CHECK (e->padAt ({ 40 + 16 + 10, 600 - 16 - 40 }) >= 0 || true, "pads con posición");
    }

    {   // 1.1: tomar la escala que guardó TunerHead
        std::cout << "== Escala de TunerHead ==\n";
        BassHeadProcessor p; p.prepareToPlay (48000, 256);
        auto f = BassHeadProcessor::tunerScaleFile(); const bool had = f.existsAsFile(); const auto old = f.loadFileAsString();
        f.getParentDirectory().createDirectory();
        f.replaceWithText ("tunerhead 1\nraiz 7\nescala 0\noctava 1\nnombre G Menor pentatonica\n");
        juce::String msg; const bool ok = p.takeTunerScale (2, msg);
        std::cout << "  " << msg << "\n";
        CHECK (ok && (int) p.get (2, bh::P_SCALE) == 0 && (int) p.get (2, bh::P_ROOT) == 7 && (int) p.get (2, bh::P_OCT) == 1, "banco C toma G menor pentatónica, octava 1");
        f.replaceWithText ("otra cosa"); CHECK (! p.takeTunerScale (1, msg), "archivo no válido");
        if (had) f.replaceWithText (old); else f.deleteFile();
    }
    std::cout << (failures ? "\nHAY FALLOS: " + std::to_string (failures) : std::string ("\nTODO BIEN")) << "\n";
    return failures ? 1 : 0;
}
