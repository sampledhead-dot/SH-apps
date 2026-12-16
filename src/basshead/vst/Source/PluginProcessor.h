// BassHead VST3 / AU / Standalone — el mismo motor (../core/basshead.h), los mismos 72 parámetros y el mismo estado que
// la versión de Melodee (CLAP): un proyecto de Melodee pasado a Ableton con MPC-Head abre aquí con todos sus ajustes.
#pragma once
#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_audio_basics/juce_audio_basics.h>
#include "../../core/basshead.h"
#include "../../core/basshead_state.h"

class BassHeadProcessor : public juce::AudioProcessor
{
public:
    static constexpr const char* kVersion = "1.1.0";   // igual que VERSION en CMakeLists.txt
    static constexpr int kNumParams = bh::NBANKS * bh::NP_BANK;

    BassHeadProcessor();
    ~BassHeadProcessor() override = default;

    void prepareToPlay (double sampleRate, int samplesPerBlock) override;
    void releaseResources() override {}
    bool isBusesLayoutSupported (const BusesLayout&) const override;
    void processBlock (juce::AudioBuffer<float>&, juce::MidiBuffer&) override;

    juce::AudioProcessorEditor* createEditor() override;
    bool hasEditor() const override { return true; }

    const juce::String getName() const override { return "BassHead"; }
    bool acceptsMidi() const override { return true; }
    bool producesMidi() const override { return false; }
    bool isMidiEffect() const override { return false; }
    double getTailLengthSeconds() const override { return 0.5; }

    // programas: los 12 presets, cargados en el banco que se ve en la ventana
    int getNumPrograms() override { return bh::NPRESETS; }
    int getCurrentProgram() override { return presetOf[(size_t) viewBank.load()]; }
    void setCurrentProgram (int) override;
    const juce::String getProgramName (int) override;
    void changeProgramName (int, const juce::String&) override {}

    void getStateInformation (juce::MemoryBlock&) override;
    void setStateInformation (const void*, int) override;

    // --- para la ventana y las pruebas
    static juce::String paramId (int bank, int i);              // "a_model", "b_tone"…
    juce::RangedAudioParameter* param (int bank, int i) const { return params[(size_t) (bank * bh::NP_BANK + i)]; }
    float get (int bank, int i) const { return param (bank, i)->convertFrom0to1 (param (bank, i)->getValue()); }
    void set (int bank, int i, float v);
    void loadPreset (int bank, int k);                          // como en Melodee: no toca escala, raíz ni octava
    int presetOf[bh::NBANKS] = { 0, 3, 6, 9 };
    std::atomic<int> viewBank { 0 };                            // banco que se ve en la ventana
    std::atomic<int> sounding { -1 };                           // pad que suena (banco·16 + pad)
    juce::MidiKeyboardState pads;                               // pads tocados con el ratón
    juce::AudioProcessorValueTreeState apvts;
    static juce::AudioProcessorValueTreeState::ParameterLayout createLayout();
    std::string stateText() const;                              // el estado en texto (lo mismo que guarda Melodee)
    // 1.1: la escala que guardó TunerHead (VST) en Documentos/SampledHead/tunerhead-escala.txt pasa al banco
    static juce::File tunerScaleFile() { return juce::File::getSpecialLocation (juce::File::userDocumentsDirectory).getChildFile ("SampledHead").getChildFile ("tunerhead-escala.txt"); }
    bool takeTunerScale (int bank, juce::String& message);

private:
    void handleMidi (const juce::MidiMessage&);
    bh::Engine eng;
    std::array<juce::RangedAudioParameter*, (size_t) kNumParams> params {};
    double lastPpq = 0;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (BassHeadProcessor)
};

// textos de los valores (iguales a la pantalla de Melodee)
juce::String bassHeadValueText (int i, float v);
