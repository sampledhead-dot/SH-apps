#pragma once
#include "PluginProcessor.h"
#include "UpdateBanner.h"

namespace bhcol
{
    const juce::Colour bg (0xff101114), panel (0xff1a1c21), panel2 (0xff23262d), line (0xff30343c), fg (0xfff2efe8),
                       muted (0xff8a8f99), orange (0xffd9600b);
    const juce::Colour bank[4] = { juce::Colour (0xffd9600b), juce::Colour (0xff2fb5a8), juce::Colour (0xff7c5cff), juce::Colour (0xffe6b422) };
}

class BassHeadLook : public juce::LookAndFeel_V4
{
public:
    BassHeadLook();
    juce::Colour accent = bhcol::orange;
    void drawRotarySlider (juce::Graphics&, int x, int y, int w, int h, float pos, float a0, float a1, juce::Slider&) override;
};

// Un mando de la página: rueda para los continuos, lista para los de valores fijos (bajo, escala, raíz…)
struct Control : public juce::Component
{
    Control (BassHeadProcessor& p, int paramIndex);
    void attach (int bank);
    void resized() override;
    void paint (juce::Graphics&) override;
    BassHeadProcessor& proc;
    const int index;
    juce::Slider knob;
    juce::ComboBox list;
    std::unique_ptr<juce::AudioProcessorValueTreeState::SliderAttachment> knobAtt;
    std::unique_ptr<juce::AudioProcessorValueTreeState::ComboBoxAttachment> listAtt;
};

class BassHeadEditor : public juce::AudioProcessorEditor, private juce::Timer
{
public:
    explicit BassHeadEditor (BassHeadProcessor&);
    ~BassHeadEditor() override;
    void paint (juce::Graphics&) override;
    void resized() override;
    void mouseDown (const juce::MouseEvent&) override;
    void mouseUp (const juce::MouseEvent&) override;

    void showBank (int b);                 // también para las pruebas
    int padAt (juce::Point<int>) const;    // pad bajo el ratón (0–15) o −1
    void tickForTests() { timerCallback(); }

private:
    void timerCallback() override;
    juce::Rectangle<int> padRect (int pad) const;
    juce::Rectangle<int> tabRect (int b) const;

    BassHeadProcessor& proc;
    BassHeadLook look;
    juce::ComboBox presetBox;
    juce::Label presetLabel;
    juce::TextButton tunerB { juce::String::fromUTF8 (u8"Tomar escala de TunerHead") };
    std::vector<std::unique_ptr<Control>> controls;
    juce::Rectangle<int> padArea, pageArea, tabsArea;
    int bank = 0, held = -1, lastSounding = -2, lastScale = -1, lastRoot = -1, lastOct = -1, lastPreset = -1;
public:
    shupdate::UpdateBanner update { "SH-apps", "basshead-vst-v", "BassHead", BassHeadProcessor::kVersion, bhcol::panel, bhcol::fg, bhcol::orange };
private:
    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (BassHeadEditor)
};
