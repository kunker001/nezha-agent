import i18n from "i18next"
import { initReactI18next } from "react-i18next"

import deTranslation from "../locales/de/translation.json"
import enTranslation from "../locales/en/translation.json"
import esTranslation from "../locales/es/translation.json"
import frTranslation from "../locales/fr/translation.json"
import glTranslation from "../locales/gl/translation.json"
import idTranslation from "../locales/id/translation.json"
import itTranslation from "../locales/it/translation.json"
import jaTranslation from "../locales/ja/translation.json"
import roTranslation from "../locales/ro/translation.json"
import ruTranslation from "../locales/ru/translation.json"
import taTranslation from "../locales/ta/translation.json"
import ukTranslation from "../locales/uk/translation.json"
import zhCNTranslation from "../locales/zh-CN/translation.json"
import zhTWTranslation from "../locales/zh-TW/translation.json"

const resources = {
    "zh-CN": {
        translation: zhCNTranslation,
    },
    "zh-TW": {
        translation: zhTWTranslation,
    },
    "en-US": {
        translation: enTranslation,
    },
    "ru-RU": {
        translation: ruTranslation,
    },
    "es-ES": {
        translation: esTranslation,
    },
    "de-DE": {
        translation: deTranslation,
    },
    "ta-IN": {
        translation: taTranslation,
    },
    "it-IT": {
        translation: itTranslation,
    },
    "fr-FR": {
        translation: frTranslation,
    },
    "id-ID": {
        translation: idTranslation,
    },
    "ja-JP": {
        translation: jaTranslation,
    },
    "ro-RO": {
        translation: roTranslation,
    },
    "uk-UA": {
        translation: ukTranslation,
    },
    "gl-ES": {
        translation: glTranslation,
    },
}

const getStoredLanguage = () => {
    try {
        if (typeof localStorage !== "undefined" && typeof localStorage.getItem === "function") {
            return localStorage.getItem("language") || "zh-CN"
        }
    } catch (e) {
        console.warn("Failed to get language from localStorage:", e)
    }
    return "zh-CN"
}

i18n.use(initReactI18next).init({
    resources,
    lng: getStoredLanguage(), // 使用localStorage中存储的语言或默认值
    fallbackLng: "zh-CN", // 当前语言的翻译没有找到时，使用的备选语言
    interpolation: {
        escapeValue: false, // react已经安全地转义
    },
})

i18n.on("languageChanged", (lng) => {
    try {
        if (typeof localStorage !== "undefined" && typeof localStorage.setItem === "function") {
            localStorage.setItem("language", lng)
        }
    } catch (e) {
        console.warn("Failed to set language to localStorage:", e)
    }
})

export default i18n
