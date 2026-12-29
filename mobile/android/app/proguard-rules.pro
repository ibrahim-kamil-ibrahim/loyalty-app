# google_mlkit_text_recognition references optional ML Kit script packages
# (Chinese/Devanagari/Japanese/Korean) that are not bundled. WAFA only uses
# the Latin script recognizer, so R8 can ignore the missing optional classes.
-dontwarn com.google.mlkit.vision.text.chinese.**
-dontwarn com.google.mlkit.vision.text.devanagari.**
-dontwarn com.google.mlkit.vision.text.japanese.**
-dontwarn com.google.mlkit.vision.text.korean.**
