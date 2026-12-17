#include "PluginEditor.h"

using namespace bh;

static juce::String u8 (const char* s) { return juce::String (juce::CharPointer_UTF8 (s)); }

// nombres con tildes para la ventana (los de PINFO van sin ellas por la pantalla de Melodee)
static const char* LABEL[NP_BANK] = { "BAJO", "ESCALA", u8"RAÍZ", "OCTAVA", "MODO", "TONO", "DECAY", u8"CARÁCTER", "SUB", u8"SATURACIÓN",
                                      "TIPO", u8"COMPRESIÓN", "WAH", "RITMO", "PROFUNDIDAD", "RESONANCIA", "VOLUMEN", "GLIDE" };
struct Page { const char* name; int p[3]; };
static const Page PAGES[6] = { { "SONIDO", { P_MODEL, P_TONE, P_CHAR } }, { "NOTAS", { P_SCALE, P_ROOT, P_OCT } },
                               { "TOCAR", { P_MODE, P_DECAY, P_GLIDE } }, { u8"SATURACIÓN", { P_DRIVE, P_SATTYPE, P_COMP } },
                               { "WAH", { P_WAH, P_WAHRATE, P_WAHDEPTH } }, { "SALIDA", { P_SUB, P_WAHRES, P_LEVEL } } };
static const char* SCALE_LABEL[NSCALES] = { u8"Menor pentatónica", "Menor", u8"Dórica", "Blues", u8"Mayor pentatónica", "Mayor",
                                            "Mixolidia", u8"Menor armónica", "Frigia", u8"Cromática" };

static juce::String niceValue (int i, float v)
{
    if (i == P_SCALE) return u8 (SCALE_LABEL[juce::jlimit (0, NSCALES - 1, (int) std::lround (v))]);
    if (i == P_SATTYPE) { const int k = juce::jlimit (0, 2, (int) std::lround (v)); return k == 1 ? u8 ("Válvula") : juce::String (SATTYPE_NAMES[k]); }
    return bassHeadValueText (i, v);
}

//==============================================================================
BassHeadLook::BassHeadLook()
{
    setColour (juce::ComboBox::backgroundColourId, bhcol::panel2);
    setColour (juce::ComboBox::outlineColourId, bhcol::line);
    setColour (juce::ComboBox::textColourId, bhcol::fg);
    setColour (juce::ComboBox::arrowColourId, bhcol::muted);
    setColour (juce::PopupMenu::backgroundColourId, bhcol::panel);
    setColour (juce::PopupMenu::textColourId, bhcol::fg);
    setColour (juce::PopupMenu::highlightedBackgroundColourId, bhcol::orange);
    setColour (juce::PopupMenu::highlightedTextColourId, bhcol::bg);
    setColour (juce::Label::textColourId, bhcol::fg);
    setColour (juce::TextButton::buttonColourId, bhcol::panel2);
}

void BassHeadLook::drawRotarySlider (juce::Graphics& g, int x, int y, int w, int h, float pos, float a0, float a1, juce::Slider&)
{
    const auto r = juce::Rectangle<float> ((float) x, (float) y, (float) w, (float) h).reduced (4.0f);
    const float size = juce::jmin (r.getWidth(), r.getHeight()), rad = size * 0.5f;
    const auto c = r.getCentre();
    const float ang = a0 + pos * (a1 - a0);
    juce::Path track; track.addCentredArc (c.x, c.y, rad - 3, rad - 3, 0, a0, a1, true);
    g.setColour (bhcol::line); g.strokePath (track, juce::PathStrokeType (4.0f, juce::PathStrokeType::curved, juce::PathStrokeType::rounded));
    juce::Path val; val.addCentredArc (c.x, c.y, rad - 3, rad - 3, 0, a0, ang, true);
    g.setColour (accent); g.strokePath (val, juce::PathStrokeType (4.0f, juce::PathStrokeType::curved, juce::PathStrokeType::rounded));
    g.setColour (bhcol::panel2); g.fillEllipse (juce::Rectangle<float> (size - 16, size - 16).withCentre (c));
    g.setColour (bhcol::fg);
    const juce::Point<float> tip (c.x + (rad - 12) * std::sin (ang), c.y - (rad - 12) * std::cos (ang));
    g.drawLine (juce::Line<float> (c, tip), 2.5f);
}

//==============================================================================
Control::Control (BassHeadProcessor& p, int paramIndex) : proc (p), index (paramIndex)
{
    if (PINFO[index].steps > 0)
    {
        for (int k = 0; k < PINFO[index].steps; ++k) list.addItem (niceValue (index, (float) k), k + 1);
        addAndMakeVisible (list);
    }
    else
    {
        knob.setSliderStyle (juce::Slider::RotaryHorizontalVerticalDrag);
        knob.setTextBoxStyle (juce::Slider::NoTextBox, false, 0, 0);
        knob.setDoubleClickReturnValue (false, 0);
        knob.onValueChange = [this] { repaint(); };
        addAndMakeVisible (knob);
    }
}

void Control::attach (int bank)
{
    knobAtt.reset(); listAtt.reset();
    const auto id = BassHeadProcessor::paramId (bank, index);
    if (PINFO[index].steps > 0) listAtt = std::make_unique<juce::AudioProcessorValueTreeState::ComboBoxAttachment> (proc.apvts, id, list);
    else
    {
        knobAtt = std::make_unique<juce::AudioProcessorValueTreeState::SliderAttachment> (proc.apvts, id, knob);
        knob.setDoubleClickReturnValue (true, proc.param (bank, index)->convertFrom0to1 (proc.param (bank, index)->getDefaultValue()));
    }
    repaint();
}

void Control::resized()
{
    auto r = getLocalBounds();
    r.removeFromTop (18);
    if (PINFO[index].steps > 0) list.setBounds (r.withSizeKeepingCentre (r.getWidth() - 6, 26).withY (r.getY() + 16));
    else knob.setBounds (r.removeFromTop (r.getHeight() - 18).withSizeKeepingCentre (58, 58));
}

void Control::paint (juce::Graphics& g)
{
    g.setColour (bhcol::muted); g.setFont (juce::FontOptions (12.0f, juce::Font::bold));
    g.drawFittedText (u8 (LABEL[index]), getLocalBounds().removeFromTop (16), juce::Justification::centred, 1);
    if (PINFO[index].steps == 0)
    {
        g.setColour (bhcol::fg); g.setFont (juce::FontOptions (13.0f));
        g.drawFittedText (niceValue (index, (float) knob.getValue()), getLocalBounds().removeFromBottom (18), juce::Justification::centred, 1);
    }
}

//==============================================================================
BassHeadEditor::BassHeadEditor (BassHeadProcessor& p) : AudioProcessorEditor (&p), proc (p)
{
    setLookAndFeel (&look);
    for (int pg = 0; pg < 6; ++pg)
        for (int k = 0; k < 3; ++k)
        {
            controls.push_back (std::make_unique<Control> (proc, PAGES[pg].p[k]));
            controls.back()->setLookAndFeel (&look);
            addAndMakeVisible (*controls.back());
        }
    // 1.2.0: dos grupos, los sintetizados y el bajo real (por estilos)
    presetBox.addSectionHeading ("Sintetizados");
    for (int k = 0; k < NPRESETS; ++k)
    {
        if (k > 0 && isReal ((int) PRESETS[k].v[P_MODEL]) && ! isReal ((int) PRESETS[k - 1].v[P_MODEL]))
            presetBox.addSectionHeading (u8 ("Bajo real (hip hop, funk, soul, jazz, nu soul, post punk…)"));
        presetBox.addItem (u8 (PRESETS[k].name), k + 1);
    }
    presetBox.onChange = [this] { const int k = presetBox.getSelectedId() - 1; if (k >= 0 && k != proc.presetOf[bank]) { proc.loadPreset (bank, k); lastPreset = k; } };
    presetBox.setTooltip ("Preset del banco: cambia el sonido, no la escala, la raíz ni la octava");
    addAndMakeVisible (presetBox);
    presetLabel.setText ("PRESET", juce::dontSendNotification);
    presetLabel.setFont (juce::FontOptions (12.0f, juce::Font::bold));
    presetLabel.setColour (juce::Label::textColourId, bhcol::muted);
    addAndMakeVisible (presetLabel);
    tunerB.setTooltip (juce::String::fromUTF8 (u8"La raíz, la escala y la octava que guardó TunerHead (modo Escala) pasan al banco que ves"));
    tunerB.onClick = [this]
    {
        juce::String msg; proc.takeTunerScale (bank, msg); repaint();
        juce::AlertWindow::showAsync (juce::MessageBoxOptions().withIconType (juce::MessageBoxIconType::InfoIcon).withTitle ("BassHead").withMessage (msg).withButton ("Aceptar", 1).withAssociatedComponent (this), nullptr);
    };
    addAndMakeVisible (tunerB);
    addChildComponent (update);
    showBank (juce::jlimit (0, NBANKS - 1, proc.viewBank.load()));
    setSize (980, 600);
    startTimerHz (30);
}

BassHeadEditor::~BassHeadEditor()
{
    stopTimer();
    if (held >= 0) proc.pads.noteOff (1, 36 + held, 0.0f);
    for (auto& c : controls) c->setLookAndFeel (nullptr);
    setLookAndFeel (nullptr);
}

void BassHeadEditor::showBank (int b)
{
    bank = juce::jlimit (0, NBANKS - 1, b);
    proc.viewBank.store (bank);
    look.accent = bhcol::bank[bank];
    for (auto& c : controls) c->attach (bank);
    presetBox.setSelectedId (proc.presetOf[bank] + 1, juce::dontSendNotification);
    lastPreset = proc.presetOf[bank];
    repaint();
}

juce::Rectangle<int> BassHeadEditor::tabRect (int b) const { return { tabsArea.getX() + b * 54, tabsArea.getY(), 48, tabsArea.getHeight() }; }

juce::Rectangle<int> BassHeadEditor::padRect (int pad) const
{
    // pad 1 abajo a la izquierda, como en la MPC
    const int col = pad % 4, row = 3 - pad / 4, gap = 8;
    const int s = (padArea.getWidth() - 3 * gap) / 4;
    return { padArea.getX() + col * (s + gap), padArea.getY() + row * (s + gap), s, s };
}

int BassHeadEditor::padAt (juce::Point<int> pt) const
{
    for (int i = 0; i < 16; ++i) if (padRect (i).contains (pt)) return i;
    return -1;
}

void BassHeadEditor::resized()
{
    auto r = getLocalBounds().reduced (16);
    auto top = r.removeFromTop (52);
    top.removeFromLeft (220);
    tabsArea = top.removeFromLeft (4 * 54).withSizeKeepingCentre (4 * 54, 40);
    top.removeFromLeft (20);
    presetLabel.setBounds (top.removeFromLeft (58).withSizeKeepingCentre (58, 24));
    presetBox.setBounds (top.removeFromLeft (230).withSizeKeepingCentre (230, 30));
    top.removeFromLeft (12);
    tunerB.setBounds (top.removeFromLeft (210).withSizeKeepingCentre (210, 30));
    if (update.isVisible()) { update.setBounds (r.removeFromBottom (36)); r.removeFromBottom (6); }
    r.removeFromTop (12);
    auto left = r.removeFromLeft (400);
    left.removeFromTop (44);
    padArea = left.removeFromTop (400).withSizeKeepingCentre (juce::jmin (left.getWidth(), 400), juce::jmin (left.getWidth(), 400));
    r.removeFromLeft (20);
    pageArea = r;
    const int bw = (pageArea.getWidth() - 12) / 2, bhh = (pageArea.getHeight() - 24) / 3;
    for (int pg = 0; pg < 6; ++pg)
    {
        const juce::Rectangle<int> box (pageArea.getX() + (pg % 2) * (bw + 12), pageArea.getY() + (pg / 2) * (bhh + 12), bw, bhh);
        auto in = box.reduced (8); in.removeFromTop (22);
        const int cw = in.getWidth() / 3;
        for (int k = 0; k < 3; ++k) controls[(size_t) (pg * 3 + k)]->setBounds (in.getX() + k * cw, in.getY(), cw, in.getHeight());
    }
}

void BassHeadEditor::paint (juce::Graphics& g)
{
    const auto bc = bhcol::bank[bank];
    g.fillAll (bhcol::bg);
    // título
    g.setColour (bhcol::fg); g.setFont (juce::FontOptions (28.0f, juce::Font::bold));
    g.drawText ("BASSHEAD", 16, 16, 200, 32, juce::Justification::centredLeft);
    g.setColour (bhcol::muted); g.setFont (juce::FontOptions (11.0f));
    g.drawText (u8 ("Sampled Head · v") + BassHeadProcessor::kVersion, 16, 46, 200, 16, juce::Justification::centredLeft);
    // pestañas de banco
    for (int b = 0; b < NBANKS; ++b)
    {
        auto t = tabRect (b).toFloat();
        const bool on = b == bank;
        g.setColour (on ? bhcol::bank[b] : bhcol::panel2); g.fillRoundedRectangle (t, 7.0f);
        g.setColour (on ? bhcol::bg : bhcol::bank[b]); g.setFont (juce::FontOptions (20.0f, juce::Font::bold));
        g.drawText (juce::String::charToString ((juce::juce_wchar) ('A' + b)), t.toNearestInt(), juce::Justification::centred);
    }
    // bajo, escala y raíz del banco
    const int model = juce::jlimit (0, NMODELS - 1, (int) std::lround (proc.get (bank, P_MODEL)));
    const int sc = juce::jlimit (0, NSCALES - 1, (int) std::lround (proc.get (bank, P_SCALE)));
    const int root = juce::jlimit (0, 11, (int) std::lround (proc.get (bank, P_ROOT))), oct = (int) std::lround (proc.get (bank, P_OCT));
    g.setColour (bc); g.setFont (juce::FontOptions (16.0f, juce::Font::bold));
    g.drawText (juce::String ("BANCO ") + (char) ('A' + bank) + u8 ("  ·  ") + MODEL_NAMES[model], padArea.getX(), padArea.getY() - 40, padArea.getWidth(), 18, juce::Justification::centredLeft);
    g.setColour (bhcol::muted); g.setFont (juce::FontOptions (13.0f));
    g.drawText (u8 (SCALE_LABEL[sc]) + " de " + ROOT_NAMES[root] + u8 ("  ·  octava ") + juce::String (oct), padArea.getX(), padArea.getY() - 17, padArea.getWidth(), 14, juce::Justification::centredLeft);
    // pads
    const int L = scaleLen (sc), snd = proc.sounding.load();
    for (int i = 0; i < 16; ++i)
    {
        auto pr = padRect (i).toFloat();
        const bool isRoot = (i % L) == 0, lit = snd == bank * 16 + i;
        g.setColour (lit ? bhcol::fg : (isRoot ? bc.withMultipliedBrightness (0.85f) : bhcol::panel2));
        g.fillRoundedRectangle (pr, 8.0f);
        if (! isRoot && ! lit) { g.setColour (bc.withAlpha (0.35f)); g.drawRoundedRectangle (pr.reduced (1), 8.0f, 1.5f); }
        const int m = padNote (sc, root, oct, i);
        g.setColour (lit || isRoot ? bhcol::bg : bhcol::fg); g.setFont (juce::FontOptions (20.0f, juce::Font::bold));
        g.drawText (juce::String (ROOT_NAMES[((m % 12) + 12) % 12]) + juce::String (m / 12 - 1), pr.toNearestInt().withTrimmedBottom (14), juce::Justification::centred);
        g.setFont (juce::FontOptions (11.0f)); g.setColour ((lit || isRoot ? bhcol::bg : bhcol::muted).withAlpha (0.8f));
        g.drawText (juce::String::charToString ((juce::juce_wchar) ('A' + bank)) + juce::String (i + 1).paddedLeft ('0', 2), pr.toNearestInt().reduced (6), juce::Justification::bottomLeft);
    }
    // cajas de las páginas
    const int bw = (pageArea.getWidth() - 12) / 2, bhh = (pageArea.getHeight() - 24) / 3;
    for (int pg = 0; pg < 6; ++pg)
    {
        const juce::Rectangle<int> box (pageArea.getX() + (pg % 2) * (bw + 12), pageArea.getY() + (pg / 2) * (bhh + 12), bw, bhh);
        g.setColour (bhcol::panel); g.fillRoundedRectangle (box.toFloat(), 10.0f);
        g.setColour (bc); g.fillRect (box.getX() + 12, box.getY() + 10, 3, 14);
        g.setColour (bhcol::fg); g.setFont (juce::FontOptions (13.0f, juce::Font::bold));
        g.drawText (u8 (PAGES[pg].name), box.getX() + 22, box.getY() + 8, box.getWidth() - 30, 18, juce::Justification::centredLeft);
    }
}

void BassHeadEditor::mouseDown (const juce::MouseEvent& e)
{
    for (int b = 0; b < NBANKS; ++b) if (tabRect (b).contains (e.getPosition())) { showBank (b); return; }
    const int pad = padAt (e.getPosition());
    if (pad >= 0)
    {
        held = bank * 16 + pad;
        proc.pads.noteOn (1, 36 + held, 0.85f);
    }
}

void BassHeadEditor::mouseUp (const juce::MouseEvent&)
{
    if (held >= 0) { proc.pads.noteOff (1, 36 + held, 0.0f); held = -1; }
}

void BassHeadEditor::timerCallback()
{
    // lo que cambie el anfitrión o el audio: pad que suena, escala, raíz, octava, preset
    const int snd = proc.sounding.load();
    const int sc = (int) std::lround (proc.get (bank, P_SCALE)), rt = (int) std::lround (proc.get (bank, P_ROOT)), oc = (int) std::lround (proc.get (bank, P_OCT));
    const int pr = proc.presetOf[bank];
    if (pr != lastPreset) { presetBox.setSelectedId (pr + 1, juce::dontSendNotification); lastPreset = pr; }
    if (snd != lastSounding || sc != lastScale || rt != lastRoot || oc != lastOct)
    {
        lastSounding = snd; lastScale = sc; lastRoot = rt; lastOct = oc;
        repaint();
    }
    static int slow = 0;
    if (++slow % 10 == 0) repaint (0, 0, getWidth(), 80);   // el nombre del bajo, si lo cambia el anfitrión
}
