cmake_minimum_required(VERSION 3.22)
# macOS mínimo antes de project(): el iMac del usuario lleva macOS 12 (Intel)
set(CMAKE_OSX_DEPLOYMENT_TARGET "10.13" CACHE STRING "macOS mínimo")
project(BassHead VERSION 1.2.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)

# JUCE: copia local (-DJUCE_DIR=/ruta/JUCE) o descarga automática (la misma versión que los otros plugins de Sampled Head)
set(JUCE_DIR "" CACHE PATH "Ruta a una copia local de JUCE")
if(JUCE_DIR)
    add_subdirectory(${JUCE_DIR} JUCE)
else()
    include(FetchContent)
    FetchContent_Declare(JUCE
        GIT_REPOSITORY https://github.com/juce-framework/JUCE.git
        GIT_TAG 9.0.5
        GIT_SHALLOW ON)
    FetchContent_MakeAvailable(JUCE)
endif()

set(FORMATS VST3 Standalone)
if(APPLE)
    list(APPEND FORMATS AU)
endif()

# OJO: PLUGIN_MANUFACTURER_CODE y PLUGIN_CODE dan el identificador del VST3 que MPC-Head escribe en el .als
# (Smhd + Bshd → ABCDEF01 9182FAEB 536D6864 42736864). No cambiarlos nunca.
juce_add_plugin(BassHead
    COMPANY_NAME "Sampled Head"
    PRODUCT_NAME "BassHead"
    BUNDLE_ID "com.sampledhead.basshead"
    PLUGIN_MANUFACTURER_CODE Smhd
    PLUGIN_CODE Bshd
    FORMATS ${FORMATS}
    IS_SYNTH TRUE
    NEEDS_MIDI_INPUT TRUE
    NEEDS_MIDI_OUTPUT FALSE
    VST3_CATEGORIES Instrument Synth
    AU_MAIN_TYPE kAudioUnitType_MusicDevice
    COPY_PLUGIN_AFTER_BUILD FALSE)

target_sources(BassHead PRIVATE Source/PluginProcessor.cpp Source/PluginEditor.cpp)

# 1.2.0: bajo real (muestras de OMB2, ~4 MB) dentro del plugin, el mismo paquete que Melodee y la web
juce_add_binary_data(BassHeadBajos SOURCES ${CMAKE_CURRENT_SOURCE_DIR}/../core/bajos/basshead-bajos.bin)
set_target_properties(BassHeadBajos PROPERTIES POSITION_INDEPENDENT_CODE ON)
target_link_libraries(BassHead PRIVATE BassHeadBajos)

target_compile_definitions(BassHead PUBLIC
    JUCE_WEB_BROWSER=0
    JUCE_USE_CURL=0
    JUCE_VST3_CAN_REPLACE_VST2=0
    JUCE_DISPLAY_SPLASH_SCREEN=0)

target_link_libraries(BassHead
    PRIVATE juce::juce_audio_utils
    PUBLIC juce::juce_recommended_config_flags juce::juce_recommended_lto_flags juce::juce_recommended_warning_flags)

# Pruebas offline (opcional): cmake -DBASSHEAD_BUILD_TESTS=ON
option(BASSHEAD_BUILD_TESTS "Compilar la app de pruebas" OFF)
if(BASSHEAD_BUILD_TESTS)
    juce_add_console_app(BassHeadTests PRODUCT_NAME "BassHeadTests")
    target_sources(BassHeadTests PRIVATE tests/TestMain.cpp Source/PluginProcessor.cpp Source/PluginEditor.cpp)
    target_compile_definitions(BassHeadTests PRIVATE JUCE_WEB_BROWSER=0 JUCE_USE_CURL=0 JUCE_STANDALONE_APPLICATION=1)
    target_link_libraries(BassHeadTests PRIVATE BassHeadBajos juce::juce_audio_utils juce::juce_recommended_config_flags)
endif()
