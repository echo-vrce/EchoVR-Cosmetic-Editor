//go:build android

package main

/*
#include <jni.h>
#include <stdint.h>
#include <stdlib.h>

// Saves the APK at path to the shared Downloads through MediaStore and opens
// the system installer on it. The installer cannot read this app's own files,
// and handing one out directly needs a FileProvider class, which the packager
// cannot add. Returns 0 when the installer was opened.
static int evr_install_apk(uintptr_t envp, uintptr_t ctxp, const char* path, const char* name) {
	JNIEnv* env = (JNIEnv*)envp;
	jobject ctx = (jobject)ctxp;
	int rc = 1;
	if ((*env)->PushLocalFrame(env, 64) != 0) { (*env)->ExceptionClear(env); return 1; }
#define CHECK(x) if ((*env)->ExceptionCheck(env) || (x) == NULL) goto done
#define STR(s) (*env)->NewStringUTF(env, s)

	jclass ctxCls = (*env)->GetObjectClass(env, ctx);
	jmethodID getCR = (*env)->GetMethodID(env, ctxCls, "getContentResolver", "()Landroid/content/ContentResolver;");
	CHECK(getCR);
	jobject cr = (*env)->CallObjectMethod(env, ctx, getCR); CHECK(cr);
	jclass crCls = (*env)->GetObjectClass(env, cr);

	jclass cvCls = (*env)->FindClass(env, "android/content/ContentValues"); CHECK(cvCls);
	jobject cv = (*env)->NewObject(env, cvCls, (*env)->GetMethodID(env, cvCls, "<init>", "()V")); CHECK(cv);
	jmethodID put = (*env)->GetMethodID(env, cvCls, "put", "(Ljava/lang/String;Ljava/lang/String;)V"); CHECK(put);
	(*env)->CallVoidMethod(env, cv, put, STR("_display_name"), STR(name));
	(*env)->CallVoidMethod(env, cv, put, STR("mime_type"), STR("application/vnd.android.package-archive"));

	jclass dlCls = (*env)->FindClass(env, "android/provider/MediaStore$Downloads"); CHECK(dlCls);
	jfieldID extF = (*env)->GetStaticFieldID(env, dlCls, "EXTERNAL_CONTENT_URI", "Landroid/net/Uri;"); CHECK(extF);
	jobject ext = (*env)->GetStaticObjectField(env, dlCls, extF); CHECK(ext);
	jmethodID insert = (*env)->GetMethodID(env, crCls, "insert", "(Landroid/net/Uri;Landroid/content/ContentValues;)Landroid/net/Uri;"); CHECK(insert);
	jobject uri = (*env)->CallObjectMethod(env, cr, insert, ext, cv); CHECK(uri);

	jmethodID openOut = (*env)->GetMethodID(env, crCls, "openOutputStream", "(Landroid/net/Uri;)Ljava/io/OutputStream;"); CHECK(openOut);
	jobject out = (*env)->CallObjectMethod(env, cr, openOut, uri); CHECK(out);
	jclass fisCls = (*env)->FindClass(env, "java/io/FileInputStream"); CHECK(fisCls);
	jobject in = (*env)->NewObject(env, fisCls, (*env)->GetMethodID(env, fisCls, "<init>", "(Ljava/lang/String;)V"), STR(path)); CHECK(in);
	jclass outCls = (*env)->FindClass(env, "java/io/OutputStream"); CHECK(outCls);
	jmethodID rd = (*env)->GetMethodID(env, fisCls, "read", "([B)I"); CHECK(rd);
	jmethodID wr = (*env)->GetMethodID(env, outCls, "write", "([BII)V"); CHECK(wr);
	jbyteArray buf = (*env)->NewByteArray(env, 1 << 18); CHECK(buf);
	for (;;) {
		jint n = (*env)->CallIntMethod(env, in, rd, buf);
		if ((*env)->ExceptionCheck(env)) goto done;
		if (n < 0) break;
		(*env)->CallVoidMethod(env, out, wr, buf, 0, n);
		if ((*env)->ExceptionCheck(env)) goto done;
	}
	(*env)->CallVoidMethod(env, out, (*env)->GetMethodID(env, outCls, "close", "()V"));
	if ((*env)->ExceptionCheck(env)) goto done;
	(*env)->CallVoidMethod(env, in, (*env)->GetMethodID(env, fisCls, "close", "()V"));
	if ((*env)->ExceptionCheck(env)) goto done;

	jclass itCls = (*env)->FindClass(env, "android/content/Intent"); CHECK(itCls);
	jobject it = (*env)->NewObject(env, itCls, (*env)->GetMethodID(env, itCls, "<init>", "(Ljava/lang/String;)V"), STR("android.intent.action.VIEW")); CHECK(it);
	jmethodID setData = (*env)->GetMethodID(env, itCls, "setDataAndType", "(Landroid/net/Uri;Ljava/lang/String;)Landroid/content/Intent;"); CHECK(setData);
	(*env)->CallObjectMethod(env, it, setData, uri, STR("application/vnd.android.package-archive"));
	if ((*env)->ExceptionCheck(env)) goto done;
	jmethodID addFlags = (*env)->GetMethodID(env, itCls, "addFlags", "(I)Landroid/content/Intent;"); CHECK(addFlags);
	(*env)->CallObjectMethod(env, it, addFlags, (jint)(0x10000000 | 1)); // NEW_TASK, GRANT_READ_URI_PERMISSION
	if ((*env)->ExceptionCheck(env)) goto done;
	jmethodID start = (*env)->GetMethodID(env, ctxCls, "startActivity", "(Landroid/content/Intent;)V"); CHECK(start);
	(*env)->CallVoidMethod(env, ctx, start, it);
	if ((*env)->ExceptionCheck(env)) goto done;
	rc = 0;
done:
	if ((*env)->ExceptionCheck(env)) { (*env)->ExceptionDescribe(env); (*env)->ExceptionClear(env); }
	(*env)->PopLocalFrame(env, NULL);
	return rc;
}
*/
import "C"

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"unsafe"

	"fyne.io/fyne/v2/driver"

	data "github.com/EchoTools/cosmetic-editor/Data"
)

// fetchAndInstall downloads the new APK and opens the system installer on it,
// which asks the user and restarts the app itself.
func fetchAndInstall(ctx context.Context, u *data.Update, progress func(float64)) (restart func() error, err error) {
	tmp := filepath.Join(data.GetSettingsDir(), "Temp", "update.apk")
	if err := u.Download(ctx, tmp, progress); err != nil {
		return nil, err
	}
	defer os.Remove(tmp)
	path, name := C.CString(tmp), C.CString("EchoVR-Cosmetics-Editor-"+filepath.Base(u.Version)+".apk")
	defer C.free(unsafe.Pointer(path))
	defer C.free(unsafe.Pointer(name))
	var rc C.int = 1
	err = driver.RunNative(func(c any) error {
		ac, ok := c.(*driver.AndroidContext)
		if !ok {
			return errors.New("not running on Android")
		}
		rc = C.evr_install_apk(C.uintptr_t(ac.Env), C.uintptr_t(ac.Ctx), path, name)
		return nil
	})
	if err == nil && rc != 0 {
		err = errors.New("the system installer could not be opened")
	}
	return nil, err
}
