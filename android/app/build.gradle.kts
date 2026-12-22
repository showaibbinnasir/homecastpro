import groovy.json.JsonSlurper

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// The phone and PC apps share one version number, from package.json.
val number = (JsonSlurper().parse(rootDir.resolve("../package.json")) as Map<*, *>)["version"] as String
val parts = number.split(".").map { it.toInt() }

android {
    namespace = "app.homecast.phone"
    compileSdk = 35
    defaultConfig {
        applicationId = "app.homecast.phone"
        minSdk = 26
        targetSdk = 35
        versionCode = parts[0] * 10000 + parts[1] * 100 + parts[2]
        versionName = number
        ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a", "x86_64") }
        buildConfigField("String", "UPDATES", "\"https://github.com/showaibbinnasir/homecastpro/releases/latest/download\"")
    }
    buildTypes {
        // The emulator reaches the test machine at 10.0.2.2.
        debug { buildConfigField("String", "UPDATES", "\"http://10.0.2.2:48124\"") }
        // Left unsigned here. The release step signs it, so tests never see the key.
        release {
            isMinifyEnabled = false
        }
    }
    buildFeatures { buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("io.github.webrtc-sdk:android:137.7151.04")
}

tasks.named("preBuild") {
    doFirst { require(file("src/main/assets/www/index.html").exists()) { "Run: node phone/build.js" } }
}
