import java.io.File
import java.io.FileInputStream
import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "app.joshlabs.tingdao"
    compileSdk = 36
    defaultConfig {
        applicationId = "app.joshlabs.tingdao"
        minSdk = 26
        targetSdk = 36
        versionCode = 65
        versionName = "2.1.1"
    }
    // 正式签名：密钥不进仓库，放 ~/.config/android/（丢了就无法覆盖升级，要备份）；没有时退回 debug 签名
    val releaseProps = File(System.getProperty("user.home"), ".config/android/tingdao-release.properties")
    signingConfigs {
        if (releaseProps.exists()) create("release") {
            val p = Properties()
            FileInputStream(releaseProps).use { p.load(it) }
            storeFile = file(p.getProperty("storeFile"))
            storePassword = p.getProperty("storePassword")
            keyAlias = p.getProperty("keyAlias")
            keyPassword = p.getProperty("keyPassword")
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
    }
    // 课程数据与五端同源离线静态包（dist/ → assets/web/）；排除遗留原生业务 UI 与 model
    sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("generated/booksData"))
    sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("generated/webPack"))
    sourceSets["main"].java.exclude("**/ui/**", "**/model/**")
    buildFeatures { compose = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2024.12.01"))
    implementation("androidx.activity:activity-compose:1.10.0")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.core:core-splashscreen:1.0.1")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("androidx.media3:media3-exoplayer:1.5.1")
    implementation("androidx.media3:media3-session:1.5.1")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}

val copyBooksData = tasks.register<Copy>("copyBooksData") {
    // 每日一句的金句池和课程数据同一条路：仓库根 public/data/ → assets/
    from("../../public/data/books-final.json", "../../public/data/daily-verses.json", "../../public/data/albums.json", "../../public/data/sources.json")
    into(layout.buildDirectory.dir("generated/booksData"))
}
val syncWebPack = tasks.register<Copy>("syncWebPack") {
    // 打包五端同源离线静态核到 assets/web/，保证 Android 启动 0ms 离线秒开
    val outDir = layout.buildDirectory.dir("generated/webPack/web")
    doFirst {
        val dir = outDir.get().asFile
        if (dir.exists()) {
            dir.walkBottomUp().forEach { it.setWritable(true) }
            dir.deleteRecursively()
        }
    }
    from("../../dist") {
        exclude("**/*.pdf", "**/_wide-check.png", "**/svg-preview.html")
        include(
            "pack-manifest.json",
            "app-shell.html",
            "index.html",
            "app.js",
            "install.js",
            "app-bar.js",
            "base-path.js",
            "styles.css",
            "tokens.css",
            "dock-pill.css",
            "about.html",
            "endpoints.json",
            "healthz.txt",
            "api-static/**",
            "avatars/**",
            "app/**",
            "covers/**",
            "course-shell/**",
            "icons/**",
            "legal/**",
            "MEN/**",
            "MEN-LIFE/**",
            "MEN-PORTRAITS/**",
            "WOMEN-V2/**",
            "WOMEN-V4/**",
            "METHODOLOGY/**",
            "JOHN/**",
            "strong-home/**",
            "data/v2/**",
            "data/guides/**",
            "data/notes/**",
            "data/nickname-words.json",
            "data/speakers.json",
            "data/build-check.json",
        )
    }
    into(outDir)
    eachFile { permissions { user { read = true; write = true } } }
}
tasks.withType<org.jetbrains.kotlin.gradle.tasks.KotlinCompile>().configureEach {
    exclude("**/ui/**", "**/model/**")
}
tasks.named("preBuild") {
    dependsOn(copyBooksData, syncWebPack)
}
