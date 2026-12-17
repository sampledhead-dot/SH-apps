#include "PluginProcessor.h"
#include "PluginEditor.h"
#include "BinaryData.h"
#include <mutex>

using namespace bh;

static juce::String u8 (const char* s) { return juce::String (juce::CharPointer_UTF8 (s)); }

juce::String bassHeadValueText (int i, float v)
{
    const int k = juce::jmax (0, (int) std::lround (v));
    switch (i)
    {
        case P_MODEL:   return MODEL_NAMES[k % NMODELS];
        case P_SCALE:   return SCALE_NAMES[k % NSCALES];
        case P_ROOT:    return ROOT_NAMES[k % 12];
        case P_OCT:     return juce::String (k);
        case P_MODE:    return MODE_NAMES[k ? 1 : 0];
        case P_SATTYPE: return SATTYPE_NAMES[k % 3];
        case P_WAH:     return k == 0 ? "Off" : (k == 1 ? "Envolvente" : "LFO tempo");
        case P_WAHRATE: return WAHRATE_NAMES[k % 9];
        case P_LEVEL:   { const float db = v > 0.0001f ? 20.0f * std::log10 (v / 0.8f) : -99.0f; return (db >= 0 ? "+" : "") + juce::String (db, 1) + " dB"; }
        default:        return juce::String (juce::roundToInt (v * 100.0f)) + " %";
    }
}

juce::String BassHeadProcessor::paramId (int bank, int i) { return juce::String::charToString ((juce::juce_wchar) ('a' + bank)) + "_" + PINFO[i].id; }

juce::AudioProcessorValueTreeState::ParameterLayout BassHeadProcessor::createLayout()
{
    juce::AudioProcessorValueTreeState::ParameterLayout layout;
    Engine def;   // valores de serie de cada banco (su preset, su escala)
    for (int b = 0; b < NBANKS; ++b)
    {
        auto group = std::make_unique<juce::AudioProcessorParameterGroup> ("bank" + juce::String (b), juce::String ("Banco ") + (char) ('A' + b), "|");
        for (int i = 0; i < NP_BANK; ++i)
        {
            const auto& P = PINFO[i];
            const juce::String name = juce::String::charToString ((juce::juce_wchar) ('A' + b)) + " " + u8 (P.name);
            const juce::ParameterID id { paramId (b, i), 1 };
            const float d = def.bank[b].p[i];
            if (P.steps > 0)
            {
                juce::StringArray choices;
                for (int k = 0; k < P.steps; ++k) choices.add (bassHeadValueText (i, (float) k));
                group->addChild (std::make_unique<juce::AudioParameterChoice> (id, name, choices, (int) std::lround (d)));
            }
            else
            {
                const int pi = i;
                group->addChild (std::make_unique<juce::AudioParameterFloat> (id, name, juce::NormalisableRange<float> (P.min, P.max), d,
                    juce::AudioParameterFloatAttributes().withStringFromValueFunction ([pi] (float v, int) { return bassHeadValueText (pi, v); })));
            }
        }
        layout.add (std::move (group));
    }
    return layout;
}

BassHeadProcessor::BassHeadProcessor()
    : AudioProcessor (BusesProperties().withOutput ("Output", juce::AudioChannelSet::stereo(), true)),
      apvts (*this, nullptr, "BASSHEAD", createLayout())
{
    // 1.2.0: el bajo real va en los datos binarios del plugin; se carga una vez para todas las instancias
    static std::once_flag once;
    std::call_once (once, [] { bh::loadBajos ((const uint8_t*) BinaryData::bassheadbajos_bin, (uint32_t) BinaryData::bassheadbajos_binSize); });
    for (int b = 0; b < NBANKS; ++b)
        for (int i = 0; i < NP_BANK; ++i)
            params[(size_t) (b * NP_BANK + i)] = apvts.getParameter (paramId (b, i));
}

bool BassHeadProcessor::isBusesLayoutSupported (const BusesLayout& l) const
{
    const auto out = l.getMainOutputChannelSet();
    return out == juce::AudioChannelSet::mono() || out == juce::AudioChannelSet::stereo();
}

void BassHeadProcessor::prepareToPlay (double sampleRate, int)
{
    eng.setSampleRate ((float) sampleRate);
    eng.allOff();
    sounding.store (-1);
}

void BassHeadProcessor::set (int bank, int i, float v)
{
    auto* p = param (bank, i);
    p->setValueNotifyingHost (p->convertTo0to1 (juce::jlimit (PINFO[i].min, PINFO[i].max, v)));
}

void BassHeadProcessor::loadPreset (int bank, int k)
{
    if (! juce::isPositiveAndBelow (bank, NBANKS) || ! juce::isPositiveAndBelow (k, NPRESETS)) return;
    for (int i = 0; i < NP_BANK; ++i)
    {
        if (i == P_SCALE || i == P_ROOT || i == P_OCT) continue;
        auto* p = param (bank, i);
        p->beginChangeGesture(); set (bank, i, PRESETS[k].v[i]); p->endChangeGesture();
    }
    presetOf[bank] = k;
    updateHostDisplay (ChangeDetails().withProgramChanged (true));
}

void BassHeadProcessor::setCurrentProgram (int k) { loadPreset (viewBank.load(), k); }
const juce::String BassHeadProcessor::getProgramName (int k) { return juce::isPositiveAndBelow (k, NPRESETS) ? juce::String (PRESETS[k].name) : juce::String(); }

void BassHeadProcessor::handleMidi (const juce::MidiMessage& m)
{
    if (m.isNoteOn())
    {
        eng.noteOn (m.getNoteNumber(), m.getFloatVelocity());
        const int idx = m.getNoteNumber() - 36;
        if (juce::isPositiveAndBelow (idx, 16 * NBANKS)) sounding.store (idx);
    }
    else if (m.isNoteOff())
    {
        eng.noteOff (m.getNoteNumber());
        if (sounding.load() == m.getNoteNumber() - 36) sounding.store (-1);
    }
    else if (m.isAllNotesOff() || m.isAllSoundOff()) { eng.allOff(); sounding.store (-1); }
}

void BassHeadProcessor::processBlock (juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midi)
{
    juce::ScopedNoDenormals noDenormals;
    const int n = buffer.getNumSamples();
    pads.processNextMidiBuffer (midi, 0, n, true);   // pads de la ventana

    for (int b = 0; b < NBANKS; ++b)
        for (int i = 0; i < NP_BANK; ++i)
            eng.bank[b].p[i] = get (b, i);

    if (auto* ph = getPlayHead())
        if (auto pos = ph->getPosition())
        {
            const float bpm = pos->getBpm() ? (float) *pos->getBpm() : eng.bpm;
            const double ppq = pos->getPpqPosition() ? *pos->getPpqPosition() : eng.beat;
            eng.setTransport (bpm, ppq, pos->getIsPlaying());
        }

    float* L = buffer.getWritePointer (0);
    int at = 0;
    for (const auto meta : midi)
    {
        const int t = juce::jlimit (0, n, meta.samplePosition);
        if (t > at) { eng.process (L + at, t - at); at = t; }
        handleMidi (meta.getMessage());
    }
    if (at < n) eng.process (L + at, n - at);
    for (int c = 1; c < buffer.getNumChannels(); ++c) buffer.copyFrom (c, 0, buffer, 0, 0, n);
    midi.clear();
}

std::string BassHeadProcessor::stateText() const
{
    float v[NBANKS][NP_BANK];
    for (int b = 0; b < NBANKS; ++b) for (int i = 0; i < NP_BANK; ++i) v[b][i] = get (b, i);
    char buf[8192];
    const int n = stateWrite (buf, (int) sizeof buf, v, presetOf);
    return std::string (buf, (size_t) n);
}

void BassHeadProcessor::getStateInformation (juce::MemoryBlock& dest)
{
    const auto s = stateText();
    dest.replaceAll (s.data(), s.size());
}

void BassHeadProcessor::setStateInformation (const void* data, int size)
{
    if (data == nullptr || size <= 0) return;
    std::string text (static_cast<const char*> (data), (size_t) size);
    text = text.c_str();   // hasta el primer \0 (detrás puede venir lo que añade el anfitrión)
    float v[NBANKS][NP_BANK];
    for (int b = 0; b < NBANKS; ++b) for (int i = 0; i < NP_BANK; ++i) v[b][i] = get (b, i);
    if (! stateRead (text.c_str(), v, presetOf)) return;
    for (int b = 0; b < NBANKS; ++b) for (int i = 0; i < NP_BANK; ++i) set (b, i, v[b][i]);
    updateHostDisplay (ChangeDetails().withProgramChanged (true));
}

juce::AudioProcessorEditor* BassHeadProcessor::createEditor() { return new BassHeadEditor (*this); }
juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter() { return new BassHeadProcessor(); }

// «tunerhead 1», «raiz 0–11», «escala 0–9», «octava 0–3 | -1» (el texto que escribe TunerHead en la MPC, el VST y la web)
bool BassHeadProcessor::takeTunerScale (int bank, juce::String& message)
{
    const auto f = tunerScaleFile();
    const auto t = f.loadFileAsString();
    if (! f.existsAsFile() || ! t.startsWith ("tunerhead 1")) { message = juce::String::fromUTF8 (u8"No hay escala de TunerHead. En TunerHead (modo Escala) pulsa «Guardar para BassHead»."); return false; }
    int root = -1, scale = -1, oct = -1;
    for (auto line : juce::StringArray::fromLines (t))
    {
        if (line.startsWith ("raiz ")) root = line.substring (5).getIntValue();
        else if (line.startsWith ("escala ")) scale = line.substring (7).getIntValue();
        else if (line.startsWith ("octava ")) oct = line.substring (7).getIntValue();
    }
    if (root < 0 || root > 11 || scale < 0 || scale >= bh::NSCALES) { message = juce::String::fromUTF8 (u8"El archivo de TunerHead no es válido."); return false; }
    set (bank, bh::P_SCALE, (float) scale); set (bank, bh::P_ROOT, (float) root);
    if (oct >= 0 && oct <= 3) set (bank, bh::P_OCT, (float) oct);
    message = juce::String ("Banco ") + juce::String::charToString ((juce::juce_wchar) ('A' + bank)) + ": " + bh::ROOT_NAMES[root] + " " + juce::String::fromUTF8 (bh::SCALE_NAMES[scale]);
    return true;
}
